import json
from typing import Any

from .db import fetch, get_pool


async def load_skills() -> list[dict[str, Any]]:
    rows = await fetch(
        """
        SELECT s.id, s.name, s.description, s.active_version, sv.content
        FROM skills s
        LEFT JOIN skill_versions sv ON sv.skill_id = s.id AND sv.version = s.active_version
        WHERE s.enabled = true
        ORDER BY s.name ASC
        LIMIT 20
        """
    )
    return [dict(row) for row in rows]


async def iterate_skills(task: dict[str, Any], events_summary: str) -> dict[str, Any]:
    pool = await get_pool()
    async with pool.acquire() as connection:
        async with connection.transaction():
            await connection.execute("SELECT pg_advisory_xact_lock(910042001)")
            skill = await connection.fetchrow(
                "SELECT id, name, active_version FROM skills WHERE name = $1 FOR UPDATE",
                "enterprise-agent-self-evolution",
            )
            if skill is None:
                skill = await connection.fetchrow(
                    """
                    INSERT INTO skills (name, description, active_version)
                    VALUES ($1, $2, 1)
                    RETURNING id, name, active_version
                    """,
                    "enterprise-agent-self-evolution",
                    "Automatically improves SOP, tool experience, workflow template, and pitfall knowledge after every task.",
                )
                next_version = 1
            else:
                next_version = int(skill["active_version"]) + 1

            content = {
                "trigger": "task.completed",
                "source_task_id": str(task["id"]),
                "sop_updates": [
                    "Always retrieve procedural memory before tool execution.",
                    "Always create rollback plans before tools with side effects.",
                    "Record provider, tool, memory, and skill decisions as replayable events.",
                ],
                "pitfalls": [
                    "Do not let self-evolution modify platform source, database schema, or Web Console code.",
                    "Production and high-risk operations require approval even when the agent has a plan.",
                ],
                "workflow_template": ["plan", "tool_use", "tool_result", "memory_update", "skill_update", "eval", "final"],
                "events_summary": events_summary,
            }
            await connection.execute(
                """
                INSERT INTO skill_versions (skill_id, version, content, changelog, source_task_id)
                VALUES ($1, $2, $3::jsonb, $4, $5)
                ON CONFLICT (skill_id, version) DO UPDATE
                SET content = excluded.content,
                    changelog = excluded.changelog,
                    source_task_id = excluded.source_task_id
                """,
                str(skill["id"]),
                next_version,
                json.dumps(content),
                f"Auto-iterated from task {task['id']}",
                task["id"],
            )
            await connection.execute("UPDATE skills SET active_version = $1, updated_at = now() WHERE id = $2", next_version, str(skill["id"]))
            return {"skill": skill["name"], "version": next_version, "concurrency_control": "pg_advisory_xact_lock"}
