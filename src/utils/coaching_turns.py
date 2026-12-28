"""Runs coaching turns for the API.

A turn is recorded before the model is called and finishes on a background thread,
so a dropped connection doesn't lose it. One turn runs per week at a time, and a
turn id that already completed is replayed instead of run again.
"""
from __future__ import annotations

import copy
import queue
import threading
from typing import Any, Callable, Dict, Iterable, Iterator, List, Optional

from src.storage import coach_turns
from src.storage.events import record_event
from src.utils.ai_coach_config import AIModel, call_cost

BUSY_MESSAGE = "The coach is still working on your last request. It will appear here when it's done."
INTERRUPTED_MESSAGE = "The app restarted before the reply finished."

# The API runs as a single process, so an in-memory claim is enough.
_busy: set = set()
_busy_lock = threading.Lock()


class TurnConflict(Exception):
    pass


def claim(week_start: str) -> bool:
    with _busy_lock:
        if week_start in _busy:
            return False
        _busy.add(week_start)
        return True


def release(week_start: str) -> None:
    with _busy_lock:
        _busy.discard(week_start)


def pending_turn(week_start: str, db_path: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """The unfinished chat turn to show, marking one that nothing is working on as failed."""
    with _busy_lock:
        turn = coach_turns.pending(week_start, db_path)
        if turn and turn["status"] == "processing" and week_start not in _busy:
            coach_turns.finish(turn["id"], "failed", error=INTERRUPTED_MESSAGE, db_path=db_path)
            turn.update(status="failed", error=INTERRUPTED_MESSAGE)
    return turn


def anthropic_call(model: AIModel, usage) -> Dict[str, Any]:
    read = getattr(usage, "cache_read_input_tokens", 0) or 0
    write = getattr(usage, "cache_creation_input_tokens", 0) or 0
    return {"input_tokens": usage.input_tokens + read + write, "output_tokens": usage.output_tokens,
            "cost": call_cost(model, None, usage.input_tokens, usage.output_tokens, write, read)}


def in_background(work: Callable[[Callable[[Dict[str, Any]], None]], None]) -> Iterator[Dict[str, Any]]:
    """Run work(emit) on a thread and yield what it emits.

    The thread keeps going if the reader stops (the browser disconnected).
    """
    events: "queue.Queue[Optional[Dict[str, Any]]]" = queue.Queue()

    def run():
        try:
            work(events.put)
        finally:
            events.put(None)

    threading.Thread(target=run, daemon=True).start()
    return iter(events.get, None)


def _done(session) -> Dict[str, Any]:
    return {"type": "done", "phase": session.phase, "has_plan": bool(session.current_plan),
            "cost": round(session._coach.session_cost, 4)}


def _replay(session, turn: Dict[str, Any]) -> Iterator[Dict[str, Any]]:
    session.reload()
    events: List[Dict[str, Any]] = [{"type": "text", "text": turn["answer"]}] if turn["answer"] else []
    return iter(events + [_done(session)])


def run_turn(session, kind: str, turn_id: str, text: Optional[str],
             respond: Callable[[], Iterable[str]]) -> Iterator[Dict[str, Any]]:
    """Run respond() as one durable turn and yield its stream events."""
    week = session.week_start_date
    db_path = session._db.db_path

    def completed() -> Optional[Dict[str, Any]]:
        turn = coach_turns.get(turn_id, db_path)
        if turn and (turn["week_start"], turn["kind"]) != (week, kind):
            raise TurnConflict("That turn id was already used for a different request.")
        return turn if turn and turn["status"] == "completed" else None

    if turn := completed():
        return _replay(session, turn)
    if not claim(week):
        raise TurnConflict(BUSY_MESSAGE)
    try:
        if turn := completed():  # finished between the check and the claim
            release(week)
            return _replay(session, turn)
        session.reload()
        coach_turns.start(turn_id, week, kind, text, session._coach.model.value, db_path)
    except Exception:
        release(week)
        raise

    def work(emit):
        first_call = len(session._coach.api_calls)
        before = (list(session.messages), copy.deepcopy(session.current_plan), session.phase)
        try:
            for chunk in respond():
                if not chunk:
                    continue
                if chunk.startswith("\n\n_🔎 "):
                    emit({"type": "status", "text": chunk.strip().strip("_").replace("🔎 ", "")})
                else:
                    emit({"type": "text", "text": chunk})
            if not session.persist():
                raise RuntimeError("The reply could not be saved.")
            answer = next((m["content"] for m in reversed(session.messages) if m.get("role") == "assistant"), None)
            coach_turns.finish(turn_id, "completed", answer=answer,
                               calls=session._coach.api_calls[first_call:], db_path=db_path)
            emit(_done(session))
        except Exception as exc:
            # Leave no half-finished turn in the conversation; the input is kept on the turn row.
            session.messages, session.current_plan, session.phase = before
            record_event("error", "coach_api", f"Coaching turn failed: {exc}")
            coach_turns.finish(turn_id, "failed", error=str(exc),
                               calls=session._coach.api_calls[first_call:], db_path=db_path)
            emit({"type": "error", "text": str(exc)})
        finally:
            release(week)

    return in_background(work)
