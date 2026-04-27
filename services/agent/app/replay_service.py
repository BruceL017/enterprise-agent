from __future__ import annotations

import csv
import io
from typing import Any

from .db import fetch

CORE_REPLAY_EVENTS = [
    "context.retrieved",
    "memory.used",
    "skill.used",
    "plan.created",
    "tool.called",
    "tool.result",
    "memory.updated",
    "skill.updated",
    "eval.completed",
]

TERMINAL_REPLAY_EVENTS = {"task.completed", "task.failed", "task.status.cancelled"}


async def replay_task(task_id: str) -> dict[str, Any]:
    rows = await fetch(
        """
        SELECT event_type, actor, summary, payload, created_at
        FROM task_events
        WHERE task_id = $1
        ORDER BY created_at ASC
        """,
        task_id,
    )
    timeline = [dict(row) for row in rows]
    event_types = [str(row["event_type"]) for row in timeline]
    missing_core_events = [event_type for event_type in CORE_REPLAY_EVENTS if event_type not in event_types]
    has_terminal_event = any(event_type in TERMINAL_REPLAY_EVENTS for event_type in event_types)
    has_created_event = any(event_type in {"task.created", "task.created_from_session"} for event_type in event_types)
    return {
        "task_id": task_id,
        "event_count": len(rows),
        "timeline": timeline,
        "integrity": {
            "ok": has_created_event and has_terminal_event and not missing_core_events,
            "has_created_event": has_created_event,
            "has_terminal_event": has_terminal_event,
            "missing_core_events": missing_core_events,
        },
    }


async def audit_events(
    task_id: str | None = None,
    tool: str | None = None,
    risk_level: str | None = None,
    environment: str | None = None,
    status: str | None = None,
    event_type: str | None = None,
    limit: int = 200,
    export_format: str = "json",
) -> dict[str, Any]:
    filters: list[str] = []
    args: list[Any] = []
    if task_id:
        args.append(task_id)
        filters.append(f"e.task_id = ${len(args)}")
    if tool:
        args.append(tool)
        filters.append(f"EXISTS (SELECT 1 FROM tool_calls tc WHERE tc.task_id = t.id AND tc.tool_name = ${len(args)})")
    if risk_level:
        args.append(risk_level)
        filters.append(f"t.risk_level = ${len(args)}")
    if environment:
        args.append(environment)
        filters.append(f"t.environment = ${len(args)}")
    if status:
        args.append(status)
        filters.append(f"t.status = ${len(args)}")
    if event_type:
        args.append(event_type)
        filters.append(f"e.event_type = ${len(args)}")
    where = f"WHERE {' AND '.join(filters)}" if filters else ""
    args.append(limit)
    rows = await fetch(
        f"""
        SELECT e.*, t.title, t.status, t.risk_level, t.environment
        FROM task_events e
        JOIN tasks t ON t.id = e.task_id
        {where}
        ORDER BY e.created_at DESC
        LIMIT ${len(args)}
        """,
        *args,
    )
    events = [dict(row) for row in rows]
    if export_format == "csv":
        output = io.StringIO()
        writer = csv.DictWriter(
            output,
            fieldnames=["id", "task_id", "title", "status", "risk_level", "environment", "event_type", "actor", "summary", "created_at"],
        )
        writer.writeheader()
        for row in events:
            writer.writerow({field: row.get(field) for field in writer.fieldnames})
        return {"format": "csv", "csv": output.getvalue(), "count": len(events)}
    return {"events": events, "count": len(events)}
