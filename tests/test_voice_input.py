"""Voice input: uploads are checked, transcribed, costed and never sent to the coach."""
import uuid

import pytest
from fastapi.testclient import TestClient

from src.api import coach_routes
from src.api.app import app
from src.storage import coach_turns
from src.utils import transcription

client = TestClient(app)
REAL_TRANSCRIBE = transcription.transcribe


@pytest.fixture(autouse=True)
def fake_provider(monkeypatch):
    seen = []

    def transcribe(audio, mime_type, terms):
        seen.append((audio, mime_type))
        return {"text": "Legs felt heavy.", "call": {"input_tokens": 300, "output_tokens": 50, "cost": 0.001}}

    monkeypatch.setattr(transcription, "transcribe", transcribe)
    monkeypatch.setattr(coach_routes, "_monday", lambda value: value)
    coach_routes._transcribe_times.clear()
    return seen


def upload(data=b"audio", content_type="audio/mp4", week=None):
    week = week or f"2002-{uuid.uuid4().hex[:8]}"
    return week, client.post("/coach/session/transcribe", data={"week_start": week},
                             files={"audio": ("note", data, content_type)})


@pytest.fixture
def plain_week(monkeypatch):
    monkeypatch.setattr(coach_routes, "_exercise_names", lambda week, db_path: [])


def test_iphone_and_chrome_recordings_are_transcribed_and_costed(fake_provider, plain_week):
    week, response = upload(content_type="audio/mp4")
    assert response.json() == {"transcript": "Legs felt heavy.", "provider": "google"}
    upload(content_type="audio/webm;codecs=opus", week=week)

    assert [mime for _, mime in fake_provider] == ["audio/m4a", "audio/webm"]
    assert coach_turns.usage_totals(week)["week"]["cost_usd"] == pytest.approx(0.002)
    assert coach_turns.pending(week) is None  # a recording is not a chat message


def test_bad_uploads_never_reach_the_provider(fake_provider, plain_week, monkeypatch):
    monkeypatch.setattr(transcription, "MAX_BYTES", 10)
    assert upload(content_type="video/quicktime")[1].status_code == 415
    assert upload(data=b"")[1].status_code == 400
    assert upload(data=b"x" * 11)[1].status_code == 413
    assert fake_provider == []


def test_provider_failure_is_reported_without_details(plain_week, monkeypatch):
    def fail(*args):
        raise RuntimeError("key=SECRET quota")

    monkeypatch.setattr(transcription, "transcribe", fail)
    _, response = upload()
    assert response.status_code == 502
    assert "SECRET" not in response.text


def test_a_runaway_client_is_slowed_down(fake_provider, plain_week, monkeypatch):
    monkeypatch.setattr(coach_routes, "TRANSCRIBE_LIMIT", 2)
    codes = [upload()[1].status_code for _ in range(3)]
    assert codes == [200, 200, 429]


def test_the_google_client_stays_open_until_the_reply_arrives(monkeypatch):
    """The SDK closes a garbage-collected client, which broke requests made on a throwaway one."""
    from types import SimpleNamespace as NS
    from google import genai

    closed = []

    class Client:
        def __init__(self, **kwargs):
            def create(**request):
                assert not closed, "client was discarded before the request finished"
                usage = NS(total_input_tokens=10, total_output_tokens=2, total_thought_tokens=0)
                return NS(status="completed", output_text="Hi", usage=usage)
            self.interactions = NS(create=create)

        def __del__(self):
            closed.append(True)

    monkeypatch.setattr(genai, "Client", Client)
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    assert REAL_TRANSCRIBE(b"audio", "audio/webm", [])["text"] == "Hi"


def test_exercise_names_from_the_plan_are_offered_as_vocabulary():
    assert coach_routes._exercise_names("1999-01-04", coach_routes.WorkoutDatabase().db_path) == []
