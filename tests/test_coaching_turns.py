"""Coaching turns are saved before the model is called, run once, and record their cost."""
import json
import threading
import time
import uuid

import pytest
from fastapi.testclient import TestClient

from src.api import coach_routes
from src.api.app import app
from src.storage import coach_turns
from src.storage.database import WorkoutDatabase
from src.utils import coaching_turns
from src.utils.ai_chat_session import AIChatSession
from src.utils.ai_coach_config import AIModel, call_cost

client = TestClient(app)


class Engine:
    model = AIModel.CLAUDE_OPUS

    def __init__(self):
        self.api_calls = []
        self.session_cost = 0.0


class Session(AIChatSession):
    """Real persistence, scripted replies."""

    def __init__(self, week):
        super().__init__(week)
        self._db = WorkoutDatabase()
        self._coach = Engine()
        self.runs = 0
        self.fail = False
        self.gate = threading.Event()
        self.gate.set()

    def chat(self, text):
        self.runs += 1
        self._append_user(text)
        yield "Nice "
        self.gate.wait(5)
        self._coach.api_calls.append({"input_tokens": 1000, "output_tokens": 100, "cost": 0.01})
        if self.fail:
            raise RuntimeError("model overloaded")
        yield "work."
        self._append_assistant("Nice work.")


@pytest.fixture
def session(monkeypatch):
    # A fresh week per test keeps the shared test database from leaking between them.
    week = f"2001-{uuid.uuid4().hex[:8]}"
    s = Session(week)
    monkeypatch.setattr(coach_routes, "_session", lambda w, model="CLAUDE_OPUS": s)
    monkeypatch.setattr(coach_routes, "_monday", lambda value: value)
    return s


def send(session, turn_id, text="Legs felt good"):
    response = client.post("/coach/session/message", json={
        "week_start": session.week_start_date, "message": text, "turn_id": turn_id})
    events = [json.loads(line[6:]) for line in response.text.split("\n\n") if line.startswith("data: ")]
    return response, events


def state(session):
    return client.get("/coach/session", params={"week_start": session.week_start_date}).json()


def wait_until_idle(week):
    for _ in range(100):
        if coaching_turns.claim(week):
            coaching_turns.release(week)
            return
        time.sleep(0.05)
    raise AssertionError("turn never finished")


def test_repeating_a_turn_id_replays_the_reply_without_running_it_again(session):
    turn = str(uuid.uuid4())
    _, first = send(session, turn)
    _, again = send(session, turn)

    assert session.runs == 1
    assert first[-1]["type"] == again[-1]["type"] == "done"
    assert again[0] == {"type": "text", "text": "Nice work."}
    after = state(session)
    assert [m["role"] for m in after["messages"]] == ["user", "assistant"]
    assert after["pending_turn"] is None
    assert after["usage"]["week"]["cost_usd"] == pytest.approx(0.01)
    assert after["usage"]["week"]["tokens"] == 1100


def test_failed_turn_keeps_the_message_for_retry_and_counts_what_it_cost(session):
    turn = str(uuid.uuid4())
    session.fail = True
    _, events = send(session, turn, "Knee was sore")
    assert events[-1] == {"type": "error", "text": "model overloaded"}

    after = state(session)
    assert after["messages"] == []
    assert after["pending_turn"]["status"] == "failed"
    assert after["pending_turn"]["input"] == "Knee was sore"

    session.fail = False
    send(session, turn, "Knee was sore")
    after = state(session)
    assert [m["content"] for m in after["messages"]] == ["Knee was sore", "Nice work."]
    assert after["pending_turn"] is None
    assert after["usage"]["week"]["cost_usd"] == pytest.approx(0.02)


def test_reply_is_saved_when_the_reader_goes_away_and_a_second_send_waits(session):
    session.gate.clear()
    events = coaching_turns.run_turn(session, "message", str(uuid.uuid4()), "Hi", lambda: session.chat("Hi"))
    assert next(events)["type"] == "text"  # then stop reading, as a sleeping phone would

    response, _ = send(session, str(uuid.uuid4()), "Are you there?")
    assert response.status_code == 409
    during = state(session)
    assert during["pending_turn"]["status"] == "processing"
    assert during["messages"] == []

    session.gate.set()
    wait_until_idle(session.week_start_date)
    assert [m["content"] for m in state(session)["messages"]] == ["Hi", "Nice work."]


def test_turn_left_processing_by_a_restart_is_offered_for_retry(session):
    coach_turns.start(str(uuid.uuid4()), session.week_start_date, "message", "Lost one", "claude-opus-5")
    pending = state(session)["pending_turn"]
    assert pending["status"] == "failed"
    assert pending["input"] == "Lost one"


def test_streamed_gemini_reply_records_the_tokens_google_reports():
    from types import SimpleNamespace as NS
    from src.utils.ai_coach_engine import AICoachEngine

    def chunk(text, total):
        usage = NS(prompt_token_count=1000, cached_content_token_count=0, candidates_token_count=40,
                   total_token_count=total)
        return NS(text=text, usage_metadata=usage, _result=NS(model_version="gemini-3.8-flash"))

    engine = AICoachEngine.__new__(AICoachEngine)
    engine.model, engine.session_cost, engine.api_calls = AIModel.GEMINI_FREE, 0.0, []
    engine.client = NS(generate_content=lambda *a, **k: iter([chunk("Hi ", 1040), chunk("there", 1300)]))

    assert "".join(engine._call_api_streaming("prompt")) == "Hi there"
    call, = engine.api_calls
    # 300 output tokens: the reply plus thinking, taken from the last chunk's total.
    assert (call["input_tokens"], call["output_tokens"]) == (1000, 300)
    assert call["cost"] > 0


def test_gemini_is_priced_by_the_model_that_answered():
    args = dict(model=AIModel.GEMINI_FREE, input_tokens=1_000_000, output_tokens=1_000_000)
    assert call_cost(served_model="models/gemini-3.8-flash", on="2026-12-31", **args) == pytest.approx(4.50)
    assert call_cost(served_model="gemini-3.8-flash", on="2027-01-01", **args) == pytest.approx(9.00)
    assert call_cost(served_model="gemini-9-unknown", **args) is None
