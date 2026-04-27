import pytest

from app import replay_service


@pytest.mark.asyncio
async def test_replay_task_reports_integrity(monkeypatch):
    async def fake_fetch(*args):
        return [
            {"event_type": "task.created", "actor": "api", "summary": "created", "payload": {}, "created_at": "t1"},
            {"event_type": "context.retrieved", "actor": "agent", "summary": "context", "payload": {}, "created_at": "t2"},
            {"event_type": "memory.used", "actor": "agent", "summary": "memory", "payload": {}, "created_at": "t3"},
            {"event_type": "skill.used", "actor": "agent", "summary": "skill", "payload": {}, "created_at": "t4"},
            {"event_type": "plan.created", "actor": "agent", "summary": "plan", "payload": {}, "created_at": "t5"},
            {"event_type": "tool.called", "actor": "agent", "summary": "tool", "payload": {}, "created_at": "t6"},
            {"event_type": "tool.result", "actor": "agent", "summary": "result", "payload": {}, "created_at": "t7"},
            {"event_type": "memory.updated", "actor": "agent", "summary": "updated", "payload": {}, "created_at": "t8"},
            {"event_type": "skill.updated", "actor": "agent", "summary": "updated", "payload": {}, "created_at": "t9"},
            {"event_type": "eval.completed", "actor": "agent", "summary": "eval", "payload": {}, "created_at": "t10"},
            {"event_type": "task.completed", "actor": "agent", "summary": "done", "payload": {}, "created_at": "t11"},
        ]

    monkeypatch.setattr(replay_service, "fetch", fake_fetch)

    result = await replay_service.replay_task("task-id")

    assert result["integrity"]["ok"] is True
    assert result["integrity"]["missing_core_events"] == []


@pytest.mark.asyncio
async def test_replay_task_reports_missing_core_events(monkeypatch):
    async def fake_fetch(*args):
        return [
            {"event_type": "task.created", "actor": "api", "summary": "created", "payload": {}, "created_at": "t1"},
            {"event_type": "task.completed", "actor": "agent", "summary": "done", "payload": {}, "created_at": "t2"},
        ]

    monkeypatch.setattr(replay_service, "fetch", fake_fetch)

    result = await replay_service.replay_task("task-id")

    assert result["integrity"]["ok"] is False
    assert "memory.used" in result["integrity"]["missing_core_events"]


@pytest.mark.asyncio
async def test_audit_events_filters_by_task_tool_status_and_event(monkeypatch):
    captured = {}

    async def fake_fetch(sql, *args):
        captured["sql"] = sql
        captured["args"] = args
        return [
            {
                "id": "event-id",
                "task_id": "task-id",
                "title": "Audit task",
                "status": "completed",
                "risk_level": "high",
                "environment": "production",
                "event_type": "approval.requested",
                "actor": "agent-runtime",
                "summary": "Approval required",
                "payload": {},
                "created_at": "2026-04-25T00:00:00Z",
            }
        ]

    monkeypatch.setattr(replay_service, "fetch", fake_fetch)

    result = await replay_service.audit_events(
        task_id="task-id",
        tool="github.merge_pr",
        risk_level="high",
        environment="production",
        status="completed",
        event_type="approval.requested",
        limit=25,
    )

    assert result["count"] == 1
    assert captured["args"] == ("task-id", "github.merge_pr", "high", "production", "completed", "approval.requested", 25)
    assert "EXISTS (SELECT 1 FROM tool_calls" in captured["sql"]


@pytest.mark.asyncio
async def test_audit_events_can_export_csv(monkeypatch):
    async def fake_fetch(*args):
        return [
            {
                "id": "event-id",
                "task_id": "task-id",
                "title": "Audit task",
                "status": "completed",
                "risk_level": "low",
                "environment": "test",
                "event_type": "task.completed",
                "actor": "agent-runtime",
                "summary": "Done",
                "payload": {},
                "created_at": "2026-04-25T00:00:00Z",
            }
        ]

    monkeypatch.setattr(replay_service, "fetch", fake_fetch)

    result = await replay_service.audit_events(export_format="csv")

    assert result["format"] == "csv"
    assert result["count"] == 1
    assert "event_type" in result["csv"]
    assert "task.completed" in result["csv"]
