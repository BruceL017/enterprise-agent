import json

import pytest

from app import task_executor


@pytest.mark.asyncio
async def test_multi_approval_resume_persists_next_pending_tool(monkeypatch):
    plan = {
        "tool_calls": [
            {"id": "toolu_one", "type": "tool_use", "name": "github.create_branch", "input": {"branch": "agent/a", "base": "main"}},
            {"id": "toolu_two", "type": "tool_use", "name": "github.commit_file", "input": {"path": "demo.html", "message": "demo"}},
        ]
    }
    task = {
        "id": "task-id",
        "status": "waiting_approval",
        "environment": "production",
        "risk_level": "high",
        "permission_mode": "workspace_write",
        "plan_state": {
            "plan": plan,
            "subagents": [],
            "tool_results": [{"tool": "github.create_branch", "output": {"status": "approval_required"}, "index": 0}],
            "pending_tool_index": 0,
            "waiting_for_approval": True,
        },
    }
    events = []
    execute_calls = []
    tool_calls = []

    async def fake_get_task(task_id):
        assert task_id == "task-id"
        return task

    async def fake_latest_approval_status(self, current_task):
        return "approved"

    async def fake_transition_task(current_task, target_status, summary, payload=None):
        updated = dict(current_task)
        updated["status"] = target_status
        events.append({"event_type": f"task.status.{target_status}", "summary": summary})
        return updated

    async def fake_call_tool(current_task, name, tool_input, approved=False):
        tool_calls.append({"name": name, "approved": approved})
        if name == "github.create_branch":
            return {"status": "completed", "resource_id": "branch-id"}
        return {"status": "approval_required", "reason": "production action requires approval"}

    async def fake_execute(sql, *args):
        execute_calls.append({"sql": sql, "args": args})
        return "OK"

    async def fake_event(task_id, event_type, actor, summary, payload=None):
        events.append({"event_type": event_type, "payload": payload or {}})

    monkeypatch.setattr(task_executor, "get_task", fake_get_task)
    monkeypatch.setattr(task_executor.TaskExecutor, "_latest_approval_status", fake_latest_approval_status)
    monkeypatch.setattr(task_executor, "transition_task", fake_transition_task)
    monkeypatch.setattr(task_executor, "call_tool", fake_call_tool)
    monkeypatch.setattr(task_executor, "execute", fake_execute)
    monkeypatch.setattr(task_executor, "event", fake_event)

    result = await task_executor.TaskExecutor().execute("task-id")

    assert result["status"] == "waiting_approval"
    assert tool_calls == [
        {"name": "github.create_branch", "approved": True},
        {"name": "github.commit_file", "approved": False},
    ]
    persisted_plan_states = [
        json.loads(call["args"][0])
        for call in execute_calls
        if "UPDATE tasks SET plan_state" in call["sql"]
    ]
    assert persisted_plan_states[-1]["pending_tool_index"] == 1
    assert persisted_plan_states[-1]["tool_results"][-1]["tool"] == "github.commit_file"
    assert "approval.resumed" in [event["event_type"] for event in events]
