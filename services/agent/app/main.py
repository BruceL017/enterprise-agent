from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel

from .db import event, execute, fetch, fetchrow
from .mcp_gateway import call_tool as call_mcp_tool
from .mcp_gateway import list_tools as list_mcp_tools
from .mcp_gateway import register_server
from .providers import provider_statuses
from .replay_service import audit_events, replay_task
from .rollback_service import dry_run_rollback_plan, execute_rollback_plan
from .state import TERMINAL_STATES
from .task_executor import TaskExecutor
from .task_store import get_task, transition_task
from .tools import TOOL_MANIFESTS

app = FastAPI(title="Enterprise Agent Runtime", version="0.1.0")
executor = TaskExecutor()


class McpRegisterRequest(BaseModel):
    name: str
    endpoint: str
    permissions: dict[str, Any] = {"mode": "read_only"}


class McpCallRequest(BaseModel):
    server_name: str
    tool_name: str
    tool_input: dict[str, Any] = {}


@app.get("/health")
async def health() -> dict[str, Any]:
    db_ok = False
    vector_ok = False
    try:
        db_ok = bool(await fetchrow("SELECT 1 AS ok"))
        vector_ok = bool(await fetchrow("SELECT 1 FROM pg_extension WHERE extname = 'vector'"))
    except Exception:
        db_ok = False
    return {
        "ok": db_ok,
        "service": "enterprise-agent-runtime",
        "db": {"ok": db_ok, "pgvector": vector_ok},
        "providers": [status.__dict__ for status in provider_statuses()],
        "tools": {"ok": True, "registered": len(TOOL_MANIFESTS)},
        "mcp": {"ok": True, "mode": "mock-adapter-boundary"},
    }


@app.get("/metrics")
async def metrics() -> dict[str, Any]:
    task_statuses = await fetch("SELECT status, count(*)::int AS count FROM tasks GROUP BY status ORDER BY status")
    tool_statuses = await fetch("SELECT status, count(*)::int AS count FROM tool_calls GROUP BY status ORDER BY status")
    pending_approvals = await fetchrow("SELECT count(*)::int AS count FROM approvals WHERE status = 'pending'")
    planned_rollbacks = await fetchrow("SELECT count(*)::int AS count FROM rollback_plans WHERE status = 'planned'")
    return {
        "tasks": {row["status"]: row["count"] for row in task_statuses},
        "tool_calls": {row["status"]: row["count"] for row in tool_statuses},
        "approvals": {"pending": pending_approvals["count"] if pending_approvals else 0},
        "rollback_plans": {"planned": planned_rollbacks["count"] if planned_rollbacks else 0},
        "providers": [status.__dict__ for status in provider_statuses()],
    }


@app.get("/metrics/prometheus", response_class=PlainTextResponse)
async def prometheus_metrics() -> str:
    payload = await metrics()
    lines = [
        "# HELP enterprise_agent_tasks Number of tasks by status.",
        "# TYPE enterprise_agent_tasks gauge",
    ]
    for status, count in payload["tasks"].items():
        lines.append(f'enterprise_agent_tasks{{status="{status}"}} {count}')
    lines.extend(
        [
            "# HELP enterprise_agent_tool_calls Number of tool calls by status.",
            "# TYPE enterprise_agent_tool_calls gauge",
        ]
    )
    for status, count in payload["tool_calls"].items():
        lines.append(f'enterprise_agent_tool_calls{{status="{status}"}} {count}')
    lines.append(f'enterprise_agent_approvals_pending {payload["approvals"]["pending"]}')
    lines.append(f'enterprise_agent_rollback_plans_planned {payload["rollback_plans"]["planned"]}')
    return "\n".join(lines) + "\n"


@app.get("/providers")
async def providers() -> dict[str, Any]:
    return {"providers": [status.__dict__ for status in provider_statuses()]}


@app.get("/tools")
async def tools() -> dict[str, Any]:
    return {"tools": TOOL_MANIFESTS}


@app.post("/runs/{task_id}/execute")
async def execute_run(task_id: str) -> dict[str, Any]:
    return await executor.execute(task_id)


@app.post("/runs/{task_id}/pause")
async def pause_run(task_id: str) -> dict[str, Any]:
    task = await get_task(task_id)
    task = await transition_task(task, "paused", "Task paused by control plane")
    return {"ok": True, "taskId": task_id, "status": task["status"]}


@app.post("/runs/{task_id}/resume")
async def resume_run(task_id: str) -> dict[str, Any]:
    task = await get_task(task_id)
    task = await transition_task(task, "running", "Task resumed by control plane")
    return {"ok": True, "taskId": task_id, "status": task["status"]}


@app.post("/runs/{task_id}/retry")
async def retry_run(task_id: str) -> dict[str, Any]:
    task = await get_task(task_id)
    if task["status"] not in TERMINAL_STATES and task["status"] != "waiting_approval":
        await event(task_id, "task.retry_skipped", "agent-runtime", f"Retry skipped from non-retryable state {task['status']}")
        return {"ok": False, "taskId": task_id, "status": task["status"], "reason": "state is not retryable"}
    await execute("UPDATE tasks SET status = 'retrying', error = NULL, updated_at = now() WHERE id = $1", task_id)
    await event(task_id, "task.status.retrying", "agent-runtime", "Task retry requested")
    await execute("UPDATE tasks SET status = 'created', updated_at = now() WHERE id = $1", task_id)
    await event(task_id, "task.retry_reset", "agent-runtime", "Task reset to created for retry")
    return await executor.execute(task_id)


@app.post("/runs/{task_id}/cancel")
async def cancel_run(task_id: str) -> dict[str, Any]:
    task = await get_task(task_id)
    if task["status"] in TERMINAL_STATES:
        return {"ok": True, "taskId": task_id, "status": task["status"]}
    task = await transition_task(task, "cancelled", "Task cancelled by control plane")
    return {"ok": True, "taskId": task_id, "status": task["status"]}


@app.get("/runs/{task_id}/replay")
async def replay_run(task_id: str) -> dict[str, Any]:
    await get_task(task_id)
    return await replay_task(task_id)


@app.get("/audit/events")
async def audit(
    task_id: str | None = None,
    tool: str | None = None,
    risk_level: str | None = None,
    environment: str | None = None,
    status: str | None = None,
    event_type: str | None = None,
    limit: int = 200,
    format: str = "json",
) -> dict[str, Any]:
    return await audit_events(
        task_id=task_id,
        tool=tool,
        risk_level=risk_level,
        environment=environment,
        status=status,
        event_type=event_type,
        limit=limit,
        export_format=format,
    )


@app.post("/rollback-plans/{rollback_plan_id}/execute")
async def rollback(rollback_plan_id: str) -> dict[str, Any]:
    return await execute_rollback_plan(rollback_plan_id)


@app.get("/rollback-plans/{rollback_plan_id}/dry-run")
async def rollback_dry_run(rollback_plan_id: str) -> dict[str, Any]:
    return await dry_run_rollback_plan(rollback_plan_id)


@app.get("/mcp/tools")
async def mcp_tools(server_name: str | None = None) -> dict[str, Any]:
    return await list_mcp_tools(server_name)


@app.post("/mcp/register")
async def mcp_register(request: McpRegisterRequest) -> dict[str, Any]:
    return await register_server(request.name, request.endpoint, request.permissions)


@app.post("/mcp/call")
async def mcp_call(request: McpCallRequest) -> dict[str, Any]:
    return await call_mcp_tool(request.server_name, request.tool_name, request.tool_input)
