from __future__ import annotations

import json
from typing import Any

from fastapi import HTTPException

from .db import event, execute, fetchrow
from .state import assert_transition


async def get_task(task_id: str) -> dict[str, Any]:
    row = await fetchrow("SELECT * FROM tasks WHERE id = $1", task_id)
    if row is None:
        raise HTTPException(status_code=404, detail="task not found")
    task = dict(row)
    for key in ("result", "plan_state"):
        if isinstance(task.get(key), str):
            task[key] = json.loads(task[key])
    return task


async def transition_task(task: dict[str, Any], target_status: str, summary: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
    current_status = str(task["status"])
    assert_transition(current_status, target_status)
    await execute("UPDATE tasks SET status = $1, updated_at = now() WHERE id = $2", target_status, task["id"])
    await event(str(task["id"]), f"task.status.{target_status}", "agent-runtime", summary, payload or {"from": current_status, "to": target_status})
    updated = dict(task)
    updated["status"] = target_status
    return updated


async def mark_started(task: dict[str, Any]) -> dict[str, Any]:
    assert_transition(str(task["status"]), "planning")
    await execute(
        "UPDATE tasks SET status = 'planning', started_at = COALESCE(started_at, now()), updated_at = now() WHERE id = $1",
        task["id"],
    )
    await event(str(task["id"]), "agent.run_started", "agent-runtime", "Agent run state machine started")
    updated = dict(task)
    updated["status"] = "planning"
    return updated
