"""Coach messages: readable length, spaced so each can be read, written from one shared context."""
import json
import xml.etree.ElementTree as ET
from types import SimpleNamespace

from src.storage.database import WorkoutDatabase
from src.utils import coach_script as cs
from src.utils.ai_coach_config import AIModel
from src.utils.zwift_workout_generator import generate_zwift_workout


def test_long_messages_become_readable_parts_split_near_the_middle():
    text = ("This session is about time-in-zone: proving your body can hold this pace longer, not harder. "
            "Good.")
    parts = cs.split_message(text)
    assert all(len(p) <= cs.MAX_MESSAGE_CHARS for p in parts)
    assert min(len(p) for p in parts) > 25  # no stray fragments
    assert " ".join(parts) == text


def test_messages_are_ascii_without_gluing_words():
    assert cs.clean_message("Legs\u2014not heart \u2013 \u201clead\u201d \U0001F525 3\u00d724") == 'Legs-not heart - "lead" 3x24'


def test_every_message_gets_time_to_be_read_and_stays_in_its_interval():
    durations = [600, 240, 30, 600]  # warm-up, effort, opener, easy
    messages = [
        {"interval": 0, "anchor": "start", "text": "Welcome."},
        {"interval": 0, "anchor": "start", "text": "Today is about holding power."},
        {"interval": 0, "anchor": "minute", "minute": 5, "text": "A lesson about mitochondria."},
        {"interval": 1, "anchor": "start", "text": "Settle in."},
        {"interval": 1, "anchor": "end", "text": "Finish it."},
        {"interval": 2, "anchor": "start", "text": "Quick opener."},
        {"interval": 3, "anchor": "minute", "minute": 40, "text": "Past the end of the ride."},
    ]
    schedule = cs.schedule_ride(messages, durations)

    times = [t for t, _ in schedule]
    assert all(b - a >= cs.GAP_SECONDS for a, b in zip(times, times[1:]))
    at = {text: t for t, text in schedule}
    assert at["Welcome."] == 3 and at["Settle in."] == 603 and at["Quick opener."] == 843
    assert 600 <= at["Finish it."] <= 840 - cs.SHOW_SECONDS
    assert at["A lesson about mitochondria."] == 300
    assert max(times) + cs.SHOW_SECONDS <= sum(durations)


def test_a_thought_that_does_not_fit_is_left_out_whole():
    long = "One two three four five. " * 12
    assert cs.schedule_ride([{"interval": 0, "anchor": "start", "text": long}], [30]) == []


def test_zwo_stays_valid_xml_whatever_the_name_and_messages_contain(tmp_path):
    nasty = "Legs & lungs: <hold> \"350W\" - it's on"
    path = generate_zwift_workout("2026-12-31", "R&D <test>", [{"name": "A & B", "duration": 60, "powerTarget": {
        "type": "range", "min": 200, "max": 200, "unit": "watts"}}], ftp=300, output_dir=str(tmp_path),
        week_number=1, messages=[(5, nasty)])
    root = ET.parse(path).getroot()
    assert root.find("name").text == "12/31 R&D <test>"
    assert root.find("workout/SteadyState/textevent").get("message") == nasty


def _seed_week(db, week_start, workouts):
    import sqlite3
    with sqlite3.connect(db.db_path) as conn:
        week = conn.execute("SELECT COALESCE(MAX(weekNumber), 0) + 1 FROM weekly_plans").fetchone()[0]
        conn.execute("INSERT INTO weekly_plans (weekNumber, startDate, plannedTSS_min, plannedTSS_max, notes, ftp)"
                     " VALUES (?, ?, 0, 0, 'Build', 300)", (week, week_start))
        ids = []
        for day, kind, name in workouts:
            plan = conn.execute("INSERT INTO daily_plans (weekNumber, dayNumber, date) VALUES (?, 1, ?)",
                                (week, day)).lastrowid
            intervals = json.dumps([{"name": "Ride", "duration": 600}]) if kind == "bike" else "[]"
            ids.append(conn.execute(
                "INSERT INTO proposed_workouts (dailyPlanId, type, name, plannedDuration, intervals, sections, notes)"
                " VALUES (?, ?, ?, 10, ?, '[]', 'Hold it steady. Stay relaxed.')", (plan, kind, name, intervals)).lastrowid)
    return ids


class FakeClient:
    """Answers the lesson plan, then one script per workout; records what it was sent."""

    def __init__(self, lessons, fail_for=()):
        self.requests, self.lessons, self.fail_for = [], lessons, fail_for
        self.messages = SimpleNamespace(stream=self.stream)

    def stream(self, **request):
        self.requests.append(request)
        task = request["messages"][0]["content"]
        if "plan this week's teaching" in task:
            reply = {"lessons": self.lessons}
        elif any(name in task.split("# This session:")[1].split("\n")[0] for name in self.fail_for):
            raise RuntimeError("overloaded")
        else:
            reply = {"messages": [{"interval": 0, "anchor": "start", "text": "From the coach."}],
                     "opening": "From the coach.", "movements": [], "finish": ""}
        usage = SimpleNamespace(input_tokens=10, output_tokens=5, cache_creation_input_tokens=0,
                                cache_read_input_tokens=0)
        final = SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(reply))], usage=usage)

        class Stream:
            def __enter__(self):
                return SimpleNamespace(get_final_message=lambda: final)

            def __exit__(self, *exc):
                return False

        return Stream()


def test_the_model_chosen_for_the_session_writes_the_messages(monkeypatch):
    from google import genai
    from src.storage import coach_turns
    from src.utils.ai_chat_session import AIChatSession

    db = WorkoutDatabase()
    _seed_week(db, "2032-03-01", [("2032-03-02", "mobility", "Flow")])
    # The recap week's plan was generated with Gemini, even though Claude is selected now.
    for turn, kind, model in (("plan-gen", "generate", "gemini-flash-latest"), ("later", "message", "claude-opus-5")):
        coach_turns.start(turn, "2032-02-23", kind, None, model, db.db_path)
        coach_turns.finish(turn, "completed", db_path=db.db_path)

    models_used = []

    class Gemini:
        def __init__(self, **kwargs):
            self.models = SimpleNamespace(generate_content=self.generate_content)

        def generate_content(self, model, contents, config):
            models_used.append(model)
            reply = {"lessons": []} if "plan this week's teaching" in contents else {"opening": "Hi.", "movements": []}
            usage = SimpleNamespace(prompt_token_count=100, cached_content_token_count=0,
                                    candidates_token_count=20, thoughts_token_count=5)
            return SimpleNamespace(text=json.dumps(reply), usage_metadata=usage, model_version="gemini-3.8-flash")

    monkeypatch.setattr(genai, "Client", Gemini)
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    session = AIChatSession("2032-02-23")
    session._db, session._coach = db, SimpleNamespace(model=AIModel.CLAUDE_OPUS, api_calls=[])
    session.briefing = lambda: "BRIEFING"

    session._write_coach_scripts("2032-03-01")

    assert set(models_used) == {"gemini-flash-latest"}
    assert [c["output_tokens"] for c in session._coach.api_calls] == [25, 25]
    assert all(c["cost"] > 0 for c in session._coach.api_calls)


def test_a_week_is_written_from_one_context_and_lessons_are_remembered(monkeypatch):
    import anthropic
    db = WorkoutDatabase()
    ride, yoga = _seed_week(db, "2031-03-03", [("2031-03-04", "bike", "Sweet Spot"), ("2031-03-05", "mobility", "Flow")])
    client = FakeClient([{"workout": ride, "topic": "Why sweet spot", "angle": "stimulus vs cost", "depth": 1}],
                        fail_for=("Flow",))
    monkeypatch.setenv("CLAUDE_API_KEY", "test")
    monkeypatch.setattr(anthropic, "Anthropic", lambda **kwargs: client)

    calls = cs.write_week("2031-03-03", db.db_path, "BRIEFING: the planner knew this.", AIModel.CLAUDE_OPUS)

    systems = {r["system"][0]["text"] for r in client.requests}
    assert len(systems) == 1 and "BRIEFING" in systems.pop()  # one shared, cacheable context
    tasks = {r["messages"][0]["content"] for r in client.requests}
    assert any("Tomorrow (Wed Mar 05): Flow (10 min)" in t for t in tasks)   # told the ride
    assert any("Yesterday (Tue Mar 04): Sweet Spot (10 min)" in t for t in tasks)  # told the yoga
    rows = {w["name"]: json.loads(w["coach_script"]) for w in cs.week_workouts("2031-03-03", db.db_path)}
    assert rows["Sweet Spot"]["messages"][0]["text"] == "From the coach."
    assert rows["Flow"]["opening"].startswith("Hold it steady.")  # plain fallback, not a failure
    assert len(calls) == 2
    lessons = cs._rows(db.db_path, "SELECT topic, workout_name FROM coach_lessons WHERE workout_date = '2031-03-04'")
    assert lessons == [{"topic": "Why sweet spot", "workout_name": "Sweet Spot"}]

    # The next week's writer is told what has been taught.
    _seed_week(db, "2031-03-10", [("2031-03-11", "bike", "Threshold")])
    client.requests.clear()
    cs.write_week("2031-03-10", db.db_path, "BRIEFING", AIModel.CLAUDE_OPUS)
    assert "Why sweet spot (depth 1" in client.requests[0]["system"][0]["text"]
