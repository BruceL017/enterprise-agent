import json
import os
from typing import Any

import asyncpg

from .observability import redact_secrets, structured_log

_pool: asyncpg.Pool | None = None


async def get_pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        _pool = await asyncpg.create_pool(dsn=os.environ["DATABASE_URL"], min_size=1, max_size=8)
    return _pool


async def fetchrow(sql: str, *args: Any) -> asyncpg.Record | None:
    pool = await get_pool()
    return await pool.fetchrow(sql, *args)


async def fetch(sql: str, *args: Any) -> list[asyncpg.Record]:
    pool = await get_pool()
    return list(await pool.fetch(sql, *args))


async def execute(sql: str, *args: Any) -> str:
    pool = await get_pool()
    return await pool.execute(sql, *args)


async def event(task_id: str, event_type: str, actor: str, summary: str, payload: dict[str, Any] | None = None) -> None:
    safe_payload = redact_secrets(payload or {})
    await execute(
        """
        INSERT INTO task_events (task_id, event_type, actor, summary, payload)
        VALUES ($1, $2, $3, $4, $5::jsonb)
        """,
        task_id,
        event_type,
        actor,
        summary,
        json.dumps(safe_payload, default=str),
    )
    structured_log(
        "info",
        event_type,
        task_id=task_id,
        session_id=str(safe_payload.get("session_id") or safe_payload.get("sessionId") or "") or None,
        tool_call_id=str(safe_payload.get("tool_call_id") or "") or None,
        trace_id=str(safe_payload.get("trace_id") or task_id),
        actor=actor,
        summary=summary,
        payload=safe_payload,
    )
