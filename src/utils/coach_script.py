"""The coach's messages inside each workout.

Every workout in a week is written from one briefing: what the planning coach knew, the
conversation that produced the plan, and the plan itself. Lessons are planned across the
week first and recorded, so the teaching builds instead of repeating. The model ties each
message to a moment ("start of interval 4"); code picks the second it appears, so there is
always time to read it.
"""
from __future__ import annotations

import json
import re
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from src.utils.ai_coach_config import AICoachConfig, AIModel, gemini_cost

DEFAULT_MODEL = AIModel.CLAUDE_OPUS
# Zwift keeps a message on screen for about 10 seconds; leave a beat before the next one.
SHOW_SECONDS = 10
GAP_SECONDS = 12
# Short enough to read in that time while working hard.
MAX_MESSAGE_CHARS = 90

_ASCII = str.maketrans({"\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"',
                        "\u2013": "-", "\u2014": "-", "\u2026": "...", "\u00d7": "x", "\u2192": "to"})


# ── Fitting messages to the screen ───────────────────────────────────────────

def clean_message(text: str) -> str:
    """One line of plain ASCII: Zwift shows other characters as boxes or drops them."""
    text = (text or "").translate(_ASCII)
    return " ".join(text.encode("ascii", "ignore").decode("ascii").split())


def _split_sentence(sentence: str, limit: int) -> List[str]:
    """Break near the middle, so no part is left as a stray couple of words."""
    if len(sentence) <= limit:
        return [sentence]
    target = len(sentence) / -(-len(sentence) // limit)
    breaks = [(m.start() + len(m.group().rstrip()), m.end()) for m in re.finditer(r"[,;:]\s+|\s+-\s+", sentence)]
    good = [b for b in breaks if b[0] <= limit and abs(b[0] - target) <= target / 2]
    if not good:
        good = [(m.start(), m.end()) for m in re.finditer(r"\s+", sentence) if m.start() <= limit]
    if not good:
        good = [(limit, limit)]
    cut, resume = min(good, key=lambda b: abs(b[0] - target))
    head = sentence[:cut].rstrip(" -")
    return [head] + _split_sentence(sentence[resume:].strip(), limit)


def split_message(text: str, limit: int = MAX_MESSAGE_CHARS) -> List[str]:
    """Long thoughts become consecutive messages, broken between sentences where possible."""
    parts: List[str] = []
    for sentence in re.split(r"(?<=[.!?])\s+", clean_message(text)):
        if not sentence:
            continue
        pieces = _split_sentence(sentence, limit)
        # Only whole sentences share a screen; rejoining split pieces would lose the punctuation.
        if len(pieces) == 1 and parts and len(parts[-1]) + 1 + len(sentence) <= limit:
            parts[-1] = f"{parts[-1]} {sentence}"
        else:
            parts += pieces
    return parts


def _desired_second(message: Dict[str, Any], start: int, duration: int) -> int:
    anchor = message.get("anchor")
    if anchor == "middle":
        return start + duration // 2
    if anchor == "end":
        return start + max(duration - 45, 0)
    if anchor == "minute":
        return start + int(message.get("minute") or 0) * 60
    return start + 3


# Cues tied to an effort win their slot; check-ins and lessons fit around them.
_PRIORITY = {"start": 0, "end": 1, "middle": 2, "minute": 2}


def schedule_ride(messages: List[Dict[str, Any]], durations: List[int]) -> List[Tuple[int, str]]:
    """(second of the ride, text) pairs, never overlapping and never cut off by the next interval."""
    starts = [sum(durations[:i]) for i in range(len(durations))]
    wanted = []
    for order, message in enumerate(messages):
        index = message.get("interval")
        if not isinstance(index, int) or not 0 <= index < len(durations) or not message.get("text"):
            continue
        anchor = message.get("anchor") if message.get("anchor") in _PRIORITY else "start"
        second = _desired_second(message, starts[index], durations[index])
        wanted.append((_PRIORITY[anchor], second, order, index, anchor, split_message(message["text"])))

    placed: List[Tuple[int, str]] = []
    for _, second, _, index, anchor, parts in sorted(wanted):
        end = starts[index] + durations[index]
        # A short final-seconds cue still needs to be fully visible.
        second = min(second, max(starts[index], end - SHOW_SECONDS * len(parts) - 2 * (len(parts) - 1)))
        slots = []
        for part in parts:
            for t in sorted(t for t, _ in placed + slots):
                if abs(second - t) < GAP_SECONDS:
                    second = t + GAP_SECONDS
            # The first cue of a short interval (an opener) may show as it ends; nothing else may.
            fits = second + SHOW_SECONDS <= end or (anchor == "start" and not slots and second < end)
            if not fits:
                break
            slots.append((second, part))
            second += GAP_SECONDS
        # Drop a thought rather than show half of it.
        if len(slots) == len(parts):
            placed += slots
    return sorted(placed)


# ── What the writer knows ────────────────────────────────────────────────────

def _rows(db_path: str, sql: str, params: tuple = ()) -> List[Dict[str, Any]]:
    conn = sqlite3.connect(db_path, timeout=30)
    conn.row_factory = sqlite3.Row
    try:
        return [dict(r) for r in conn.execute(sql, params).fetchall()]
    finally:
        conn.close()


def week_workouts(week_start: str, db_path: str) -> List[Dict[str, Any]]:
    return _rows(db_path, "SELECT p.*, d.date, w.notes AS week_notes, w.ftp FROM proposed_workouts p"
                          " JOIN daily_plans d ON d.id = p.dailyPlanId"
                          " JOIN weekly_plans w ON w.weekNumber = d.weekNumber"
                          " WHERE d.date BETWEEN ? AND date(?, '+6 days') AND p.type != 'rest'"
                          " ORDER BY d.date, p.id", (week_start, week_start))


def _day_label(value: str) -> str:
    return f"{datetime.strptime(value[:10], '%Y-%m-%d'):%a %b %d}"


def _power_label(target: Dict[str, Any], ftp: int) -> str:
    if not isinstance(target, dict):
        return ""
    if "start" in target and "end" in target:
        return f"{target['start'].get('value')}->{target['end'].get('value')}% FTP"
    low, high = target.get("min"), target.get("max")
    if low is None:
        return f"{target.get('value')}"
    watts = target.get("unit") == "watts"
    share = f" ({round((low + high) / 2 / ftp * 100)}% FTP)" if watts and ftp else ""
    return f"{low}-{high}{'W' if watts else '% FTP'}{share}"


def _intervals(row: Dict[str, Any]) -> List[Dict[str, Any]]:
    return json.loads(row.get("intervals") or "[]")


def _sections(row: Dict[str, Any]) -> List[Dict[str, Any]]:
    return json.loads(row.get("sections") or "[]")


def _plan_text(workouts: List[Dict[str, Any]]) -> str:
    lines = [f"# The plan you wrote for this week\n{workouts[0].get('week_notes')}"]
    for w in workouts:
        lines.append(f"\n## {_day_label(w['date'])}: {w['name']} ({w['type']}, {w.get('plannedDuration')} min,"
                     f" TSS {w.get('plannedTSS_min')}-{w.get('plannedTSS_max')})")
        if w.get("why"):
            lines.append(f"Why: {w['why']}")
        if w.get("notes"):
            lines.append(f"Notes: {w['notes']}")
    return "\n".join(lines)


def _calendar_text(db_path: str, workouts: List[Dict[str, Any]], written_on: str) -> str:
    """This week day by day, so the coach never guesses what happened when."""
    first, last = workouts[0]["date"], workouts[-1]["date"]
    done = _rows(db_path, "SELECT substr(w.workout_day, 1, 10) AS day, w.workout_title AS title,"
                          " w.proposed_workout_name AS planned, w.athlete_comments AS comment,"
                          " a.execution_score AS score FROM workouts w LEFT JOIN workout_analyses a"
                          " ON a.workout_id = w.id WHERE substr(w.workout_day, 1, 10) BETWEEN ? AND ?",
                 (first, last))
    lines = [f"# This week so far (written on {_day_label(written_on)}; nothing has happened unless listed)"]
    for d in done:
        score = f", execution {d['score']}/10" if d.get("score") else ""
        comment = f", athlete said: {d['comment']}" if d.get("comment") else ""
        lines.append(f"- {_day_label(d['day'])} done: {d['planned'] or d['title']}{score}{comment}")
    if not done:
        lines.append("- nothing recorded yet")
    return "\n".join(lines)


def _taught_text(db_path: str, workouts: List[Dict[str, Any]]) -> str:
    """Lessons already delivered or queued. One for a past session that never happened is free again."""
    rows = _rows(db_path, "SELECT l.*, EXISTS(SELECT 1 FROM workouts w WHERE substr(w.workout_day, 1, 10)"
                          " = l.workout_date) AS done FROM coach_lessons l ORDER BY l.workout_date DESC LIMIT 80")
    this_week = {(w["date"], w["name"]) for w in workouts}
    lines = [f"- {r['topic']} (depth {r['depth']}, {r['workout_date']}): {r['angle']}" for r in rows
             if (r["done"] or r["workout_date"] >= date.today().isoformat())
             and (r["workout_date"], r["workout_name"]) not in this_week]
    return "# Lessons you have already taught this athlete\n" + ("\n".join(lines) or "- none yet")


def _day_context(row: Dict[str, Any], workouts: List[Dict[str, Any]]) -> str:
    """The neighbouring days, worked out here so the coach never miscounts them."""
    day = date.fromisoformat(row["date"][:10])
    week_start = date.fromisoformat(week_start_of(row["date"]))
    lines = [f"# When this is read: {_day_label(row['date'])}"]
    for offset, label in ((-1, "Yesterday"), (0, "Also today"), (1, "Tomorrow")):
        other = day + timedelta(days=offset)
        if not 0 <= (other - week_start).days <= 6:
            continue
        names = [f"{w['name']} ({w.get('plannedDuration')} min)" for w in workouts
                 if w["date"][:10] == other.isoformat() and w["id"] != row["id"]]
        lines.append(f"- {label} ({_day_label(other.isoformat())}): {'; '.join(names) or 'nothing planned'}")
    return "\n".join(lines)


def _details(row: Dict[str, Any], db_path: str) -> str:
    from src.storage import strength_log
    from src.utils.progression import classify_archetype, get_progression

    lines = [f"# This session: {_day_label(row['date'])} {row['name']} ({row['type']},"
             f" {row.get('plannedDuration')} min)"]
    if row.get("why"):
        lines.append(f"Why you planned it: {row['why']}")
    intervals = _intervals(row)
    if intervals:
        ftp = row.get("ftp") or 0
        lines.append(f"\n## Intervals (index: name - seconds @ target), FTP {ftp}W")
        lines += [f"{i}: {v.get('name')} - {v.get('duration')}s @ {_power_label(v.get('powerTarget'), ftp)}"
                  for i, v in enumerate(intervals)]
        history = get_progression(classify_archetype(row["name"]), limit=4, db_path=db_path)
        if history:
            lines.append("\n## Previous sessions of this type")
            lines += [f"- {h['workout_date']} {h['name']}: {h['structure']}, avg {h['work_avg_power'] or 0:.0f}W,"
                      f" execution {h['execution_score']}" for h in history]
    sections = _sections(row)
    if sections:
        lines.append(f"\n## Movements, sets and form cues\n{json.dumps(sections)[:8000]}")
        names = [e.get("name") for s in sections for e in s.get("exercises", [])]
        logged = [f"- {name}: {'; '.join(strength_log.describe(x) for x in sessions)}"
                  for n in names if n for name, sessions in strength_log.history(n, 12, 3, db_path).items()]
        if logged:
            lines.append("\n## Logged lifts (newest first)")
            lines += logged
    return "\n".join(lines)


# ── Writing ──────────────────────────────────────────────────────────────────

_VOICE = """You are this athlete's coach, writing what you would say during today's session, with the same
knowledge and strategy you used to plan their week (below). Talk directly to them ("you"), warmly and
plainly, like you're in the room. They want to keep learning: explain why the work matters and teach the
training science behind it (what adapts and how, why this intensity, duration, rest or movement), going
deeper than slogans, in everyday words, tied to what they're doing at that moment.
Honesty: everything about the athlete (sessions, numbers, dates, how they feel) must come from the facts
given; a session is only done if listed as done - otherwise it is planned, even if its day has passed.
You are writing ahead of time, and each message is read on its session's day. Say "yesterday", "today",
"tonight" and "tomorrow" only as "When this is read" lists them; otherwise name the weekday. You can't
know how a session will go, so closing messages never say a target was hit or praise how it went: say
what a good one looks like, or what to do next.
Well-established training science is welcome; say when evidence is mixed, cite no studies or statistics,
and never promise injury prevention. Plain text, no emojis, no hashtags, no ALL CAPS."""

_LESSON_TASK = """# Your task: plan this week's teaching
Choose one or two lessons for each ride and strength session, and one for each other session. Build a
curriculum, like a coach who teaches a bit more each week: don't repeat a topic already taught unless
you go a level deeper with a new angle (depth 2 or 3). Tie each to that session and the training block,
and vary the ground over time (physiology, pacing and execution, fuelling, recovery, strength and
movement, planning and periodisation).

Sessions: {sessions}

Return only JSON:
{{"lessons": [{{"workout": <id>, "topic": "short name", "angle": "one sentence on what you'll teach",
               "depth": 1}}]}}"""

_RIDE_TASK = """# Your task
Write the on-screen messages for this indoor ride. Zwift shows each for about 10 seconds while they
pedal, and already shows the target power and countdown, so don't just repeat them.

Teach these lessons, each as 3-5 messages in a row in the warm-up, a recovery or easy riding, never
during a hard effort:
{lessons}

- Keep each message under {limit} characters; under 60 during efforts at 90% FTP or harder.
- For a longer explanation, give several messages in a row with the same anchor: each must be a
  complete sentence, and they appear 12 seconds apart.
- Moderate amount: open with what today is and why (2-4 messages); at the end of the warm-up say what a
  good session looks like and any bail-out rule from the notes; at each work interval a focus at the
  start, a check-in in the middle if it is 3 minutes or longer, encouragement at the end; in
  recoveries, what's next; in long efforts and easy riding, something every 3-5 minutes; wrap up in
  the cool-down with what to do after.

Anchors: "start", "middle", "end" (about 45 seconds before the interval ends) or "minute" with a
"minute" number counted from the start of that interval.

Return only JSON:
{{"messages": [{{"interval": 0, "anchor": "start", "text": "..."}},
              {{"interval": 3, "anchor": "minute", "minute": 8, "text": "..."}}]}}"""

_GYM_TASK = """# Your task
Write your messages for this session as it appears in the app's gym mode. Form cues are shown
separately, so don't repeat technique instructions.

Teach these lessons, in movement intros and rest or hold messages:
{lessons}

- "opening": 2-3 sentences shown before starting: what today is for and how it follows from their week.
- For movements: "intro" (why this one, this week) shown on the first set; "rest" (or "hold" for timed
  stretches): part of a lesson or encouragement, only where you have something worth saying.
- "finish": one or two sentences to close.
- Each message at most 280 characters. Not every movement needs one; no filler.

Return only JSON:
{{"opening": "...", "movements": [{{"exercise": "<exact name>", "moment": "intro", "text": "..."}}],
  "finish": "..."}}"""

_SHORT_TASK = """# Your task
This session has no timed intervals or movements in the app. Write an "opening" (2-4 sentences shown
before it: why it's there and what to focus on) and a "finish" (one sentence).
Lesson to include: {lessons}

Return only JSON:
{{"opening": "...", "movements": [], "finish": "..."}}"""


def _ask(client, model: AIModel, system: str, task: str, calls: List[Dict[str, Any]]) -> Dict[str, Any]:
    if model.is_gemini:
        text = _ask_gemini(client, model, system, task, calls)
    else:
        text = _ask_claude(client, model, system, task, calls)
    return json.JSONDecoder().raw_decode(text[text.find("{"):])[0]


def _ask_claude(client, model: AIModel, system: str, task: str, calls: List[Dict[str, Any]]) -> str:
    from src.utils.coaching_turns import anthropic_call

    params: Dict[str, Any] = {
        "model": model.value, "max_tokens": 16000,
        # Every session in the week shares this block, so it is cached after the first call.
        "system": [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
        "messages": [{"role": "user", "content": task}],
    }
    if model in (AIModel.CLAUDE_OPUS, AIModel.CLAUDE_SONNET):
        params["output_config"] = {"effort": "medium"}
    with client.messages.stream(**params) as stream:
        final = stream.get_final_message()
    calls.append(anthropic_call(model, final.usage))
    return "".join(b.text for b in final.content if b.type == "text")


def _ask_gemini(client, model: AIModel, system: str, task: str, calls: List[Dict[str, Any]]) -> str:
    response = client.models.generate_content(
        model=model.value, contents=task,
        config={"system_instruction": system, "max_output_tokens": 32000, "response_mime_type": "application/json"})
    usage = response.usage_metadata
    prompt, cached = usage.prompt_token_count or 0, usage.cached_content_token_count or 0
    output = (usage.candidates_token_count or 0) + (usage.thoughts_token_count or 0)
    calls.append({"input_tokens": prompt, "output_tokens": output,
                  "cost": gemini_cost(response.model_version, prompt - cached, output, cached)})
    return response.text or ""


def _client(model: AIModel):
    """The provider client for a model, or None without its key."""
    config = AICoachConfig()
    if model.is_gemini:
        from google import genai
        key = config.gemini_api_key
        return genai.Client(api_key=key, http_options={"timeout": 300_000}) if key else None
    from anthropic import Anthropic
    return Anthropic(api_key=config.claude_api_key) if config.claude_api_key else None


def _lesson_lines(lessons: List[Dict[str, Any]]) -> str:
    return "\n".join(f"- {x['topic']} (depth {x.get('depth', 1)}): {x.get('angle', '')}" for x in lessons) or "- none"


def _task_for(row: Dict[str, Any], lessons: List[Dict[str, Any]]) -> str:
    if _intervals(row):
        return _RIDE_TASK.format(lessons=_lesson_lines(lessons), limit=MAX_MESSAGE_CHARS)
    template = _GYM_TASK if _sections(row) else _SHORT_TASK
    return template.format(lessons=_lesson_lines(lessons))


def _first_sentences(text: Optional[str], count: int = 2) -> str:
    return " ".join(re.split(r"(?<=[.!?])\s+|\n", (text or "").strip())[:count])


def fallback_script(row: Dict[str, Any]) -> Dict[str, Any]:
    """Plain messages from the plan itself, for when the writer can't be reached."""
    why = _first_sentences(row.get("why") or row.get("notes"))
    intervals = _intervals(row)
    if intervals:
        messages = [{"interval": 0, "anchor": "start", "text": f"Today: {row['name']}."}]
        if why:
            messages.append({"interval": 0, "anchor": "start", "text": why})
        messages += [{"interval": i, "anchor": "start", "text": f"{v.get('name')}."}
                     for i, v in enumerate(intervals) if i and v.get("name")]
        return {"messages": messages}
    return {"opening": why, "movements": [], "finish": ""}


def write_week(week_start: str, db_path: str, briefing: str, model: AIModel = DEFAULT_MODEL,
               from_date: Optional[str] = None) -> List[Dict[str, Any]]:
    """Write and save the messages for a week's workouts. Returns the usage of each model call."""
    from src.storage.events import record_event

    workouts = week_workouts(week_start, db_path)
    targets = [w for w in workouts if w["date"] >= (from_date or week_start)]
    if not targets:
        return []
    calls: List[Dict[str, Any]] = []
    system = "\n\n".join([_VOICE, briefing, _plan_text(workouts),
                          _calendar_text(db_path, workouts, date.today().isoformat()),
                          _taught_text(db_path, targets)])

    client = _client(model)  # held until every call returns
    lessons: Dict[int, List[Dict[str, Any]]] = {}
    try:
        if not client:
            raise RuntimeError(f"No API key for {model.value}")
        sessions = "; ".join(f"id {w['id']}: {_day_label(w['date'])} {w['name']} ({w['type']})" for w in targets)
        for item in _ask(client, model, system, _LESSON_TASK.format(sessions=sessions), calls)["lessons"]:
            lessons.setdefault(int(item["workout"]), []).append(item)
    except Exception as exc:
        record_event("warning", "coach_script", f"Couldn't plan this week's lessons: {exc}")

    def one(row):
        try:
            if not client:
                raise RuntimeError(f"No API key for {model.value}")
            task = "\n\n".join([_day_context(row, workouts), _details(row, db_path),
                                _task_for(row, lessons.get(row["id"], []))])
            return row, _ask(client, model, system, task, calls), True
        except Exception as exc:  # a saved plan must never fail over commentary
            record_event("warning", "coach_script", f"Plain messages used for {row['name']}: {exc}")
            return row, fallback_script(row), False

    with ThreadPoolExecutor(max_workers=3) as pool:
        written = list(pool.map(one, targets))

    conn = sqlite3.connect(db_path, timeout=30)
    try:
        with conn:
            for row, script, by_coach in written:
                conn.execute("UPDATE proposed_workouts SET coach_script = ? WHERE id = ?",
                             (json.dumps(script), row["id"]))
                if not by_coach:
                    continue
                conn.execute("DELETE FROM coach_lessons WHERE workout_date = ? AND workout_name = ?",
                             (row["date"], row["name"]))
                conn.executemany(
                    "INSERT INTO coach_lessons (workout_date, workout_name, topic, angle, depth) VALUES (?, ?, ?, ?, ?)",
                    [(row["date"], row["name"], x["topic"], x.get("angle"), int(x.get("depth") or 1))
                     for x in lessons.get(row["id"], [])])
    finally:
        conn.close()
    return calls


def week_start_of(day: str) -> str:
    d = datetime.strptime(day[:10], "%Y-%m-%d").date()
    return (d - timedelta(days=d.weekday())).isoformat()


def ride_messages(row: Dict[str, Any]) -> List[Tuple[int, str]]:
    """The timed messages for a bike workout's saved script (plain ones if it has none)."""
    script = json.loads(row["coach_script"]) if row.get("coach_script") else fallback_script(row)
    return schedule_ride(script.get("messages", []), [int(v.get("duration") or 0) for v in _intervals(row)])
