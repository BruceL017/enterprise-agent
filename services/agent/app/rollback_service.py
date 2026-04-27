from __future__ import annotations

import json
from typing import Any

from .db import event, execute, fetchrow


COMPENSATION_BY_STRATEGY: dict[str, str] = {
    "transaction": "Mark transaction as reverted or run a stored compensating operation.",
    "reverse_sql": "Execute generated reverse SQL in the same environment after approval.",
    "revert_commit": "Create a revert commit for the merged PR/MR.",
    "version_restore": "Restore the previous version of the artifact, document, skill, or SOP.",
    "compensation": "Apply a domain-specific compensating action and append a correction event.",
}


async def execute_rollback_plan(rollback_plan_id: str, actor: str = "agent-runtime") -> dict[str, Any]:
    plan = await fetchrow("SELECT * FROM rollback_plans WHERE id = $1", rollback_plan_id)
    if plan is None:
        raise ValueError("rollback plan not found")

    result = {
        "mode": "compensating_rollback",
        "strategy": plan["strategy"],
        "action": COMPENSATION_BY_STRATEGY.get(plan["strategy"], "Apply manual compensation."),
        "rollback_plan_id": rollback_plan_id,
    }
    await execute(
        """
        UPDATE rollback_plans
        SET status = 'executed', executed_at = now(), executed_result = $1::jsonb
        WHERE id = $2
        """,
        json.dumps(result),
        rollback_plan_id,
    )
    await event(str(plan["task_id"]), "rollback.executed", actor, f"Executed compensating rollback: {plan['strategy']}", result)
    return result


async def dry_run_rollback_plan(rollback_plan_id: str) -> dict[str, Any]:
    plan = await fetchrow("SELECT * FROM rollback_plans WHERE id = $1", rollback_plan_id)
    if plan is None:
        raise ValueError("rollback plan not found")
    result = {
        "mode": "dry_run",
        "strategy": plan["strategy"],
        "planned_action": COMPENSATION_BY_STRATEGY.get(plan["strategy"], "Apply manual compensation."),
        "plan": plan["plan"],
        "would_write_events": ["rollback.executed"],
        "safe_to_execute": plan["status"] == "planned",
    }
    await event(str(plan["task_id"]), "rollback.dry_run", "agent-runtime", f"Dry-run rollback plan: {plan['strategy']}", result)
    return result
