import pytest

from app import rollback_service


@pytest.mark.asyncio
async def test_rollback_dry_run_missing_plan_raises(monkeypatch):
    async def fake_fetchrow(*args, **kwargs):
        return None

    monkeypatch.setattr(rollback_service, "fetchrow", fake_fetchrow)
    with pytest.raises(ValueError):
        await rollback_service.dry_run_rollback_plan("00000000-0000-0000-0000-000000000000")


@pytest.mark.asyncio
async def test_rollback_dry_run_writes_audit_event(monkeypatch):
    events = []

    async def fake_fetchrow(*args, **kwargs):
        return {
            "id": "rollback-plan-id",
            "task_id": "task-id",
            "strategy": "reverse_sql",
            "status": "planned",
            "plan": {"sql": "update example set enabled = false"},
        }

    async def fake_event(task_id, event_type, actor, summary, payload=None):
        events.append({"task_id": task_id, "event_type": event_type, "payload": payload or {}})

    monkeypatch.setattr(rollback_service, "fetchrow", fake_fetchrow)
    monkeypatch.setattr(rollback_service, "event", fake_event)

    result = await rollback_service.dry_run_rollback_plan("rollback-plan-id")

    assert result["mode"] == "dry_run"
    assert result["safe_to_execute"] is True
    assert events == [
        {
            "task_id": "task-id",
            "event_type": "rollback.dry_run",
            "payload": result,
        }
    ]
