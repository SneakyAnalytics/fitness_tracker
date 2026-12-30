"""One row per coaching turn: what was asked, whether it finished, and what it cost.

The row is written before the model is called, so a turn survives a dropped
connection or a restart. Chat history itself stays in coach_chat_sessions.
"""
from __future__ import annotations

import sqlite3
from datetime import datetime
from typing import Any, Dict, Iterable, Optional

from src.config import get_db_path

# Kinds that add to the conversation and can be retried from the chat box.
CHAT_KINDS = ("begin", "message", "generate", "edit")


def _conn(db_path: Optional[str]) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path or get_db_path(), timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def get(turn_id: str, db_path: Optional[str] = None) -> Optional[Dict[str, Any]]:
    with _conn(db_path) as conn:
        row = conn.execute("SELECT * FROM coach_turns WHERE id = ?", (turn_id,)).fetchone()
    return dict(row) if row else None


def start(turn_id: str, week_start: str, kind: str, text: Optional[str], model: str,
          db_path: Optional[str] = None) -> None:
    """Insert a turn as processing. A retry reuses the row, keeping the usage already spent."""
    with _conn(db_path) as conn:
        conn.execute(
            "INSERT INTO coach_turns (id, week_start, kind, input, status, model, created_at)"
            " VALUES (?, ?, ?, ?, 'processing', ?, ?)"
            " ON CONFLICT(id) DO UPDATE SET status = 'processing', error = NULL, model = excluded.model",
            (turn_id, week_start, kind, text, model, _now()))


def finish(turn_id: str, status: str, answer: Optional[str] = None, error: Optional[str] = None,
           calls: Iterable[Dict[str, Any]] = (), db_path: Optional[str] = None) -> None:
    """Close a turn, adding the usage of every model call it made."""
    calls = list(calls)
    with _conn(db_path) as conn:
        conn.execute(
            "UPDATE coach_turns SET status = ?, answer = ?, error = ?, completed_at = ?,"
            " input_tokens = input_tokens + ?, output_tokens = output_tokens + ?,"
            " cost_usd = cost_usd + ?, unpriced_tokens = unpriced_tokens + ? WHERE id = ?",
            (status, answer, error, _now(),
             sum(c["input_tokens"] for c in calls), sum(c["output_tokens"] for c in calls),
             sum(c["cost"] or 0 for c in calls),
             sum(c["input_tokens"] + c["output_tokens"] for c in calls if c["cost"] is None),
             turn_id))


def pending(week_start: str, db_path: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """The week's latest chat turn, if it hasn't completed."""
    marks = ",".join("?" * len(CHAT_KINDS))
    with _conn(db_path) as conn:
        row = conn.execute(
            f"SELECT id, kind, input, status, error FROM coach_turns WHERE week_start = ? AND kind IN ({marks})"
            " ORDER BY created_at DESC, rowid DESC LIMIT 1", (week_start, *CHAT_KINDS)).fetchone()
    return dict(row) if row and row["status"] != "completed" else None


def planning_model(week_start: str, db_path: Optional[str] = None) -> Optional[str]:
    """The model chosen for that week's coaching session: the one that generated the plan if recorded."""
    with _conn(db_path) as conn:
        row = conn.execute(
            "SELECT model FROM coach_turns WHERE week_start = ? AND status = 'completed'"
            " AND kind IN ('generate', 'edit', 'message', 'begin')"
            " ORDER BY kind = 'generate' DESC, created_at DESC, rowid DESC LIMIT 1", (week_start,)).fetchone()
    return row["model"] if row else None


def usage_totals(week_start: str, db_path: Optional[str] = None) -> Dict[str, Dict[str, Any]]:
    """Spend for one week's coaching and for the current calendar month."""
    month = _now()[:7]
    sums = ("SELECT COALESCE(SUM(cost_usd), 0) AS cost_usd,"
            " COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens,"
            " COALESCE(SUM(unpriced_tokens), 0) AS unpriced_tokens FROM coach_turns WHERE ")
    with _conn(db_path) as conn:
        week = dict(conn.execute(sums + "week_start = ?", (week_start,)).fetchone())
        this_month = dict(conn.execute(sums + "substr(created_at, 1, 7) = ?", (month,)).fetchone())
    return {"week": week, "month": {**this_month, "month": month}}
