import json

import pytest

from app import tools


def task(environment="test", risk_level="low", permission_mode="workspace_write"):
    return {
        "id": "task-id",
        "environment": environment,
        "risk_level": risk_level,
        "permission_mode": permission_mode,
    }


def test_tool_input_schema_rejects_missing_required_field():
    errors = tools.validate_tool_payload(tools.TOOL_MANIFESTS["file.write"], {"artifact_type": "html"}, "input")

    assert errors == ["input.title is required"]


def test_tool_input_schema_rejects_wrong_type():
    errors = tools.validate_tool_payload(tools.TOOL_MANIFESTS["supabase.read_sql"], {"sql": 42}, "input")

    assert errors == ["input.sql must be string"]


@pytest.mark.asyncio
async def test_github_repo_status_falls_back_without_readonly_config(monkeypatch):
    monkeypatch.delenv("GITHUB_READONLY_REPO", raising=False)
    monkeypatch.delenv("GITHUB_REPO", raising=False)

    result = await tools.execute_github_repo_status({})

    assert result["operation"] == "get_repo_status"
    assert result["mode"] == "mock_fallback_no_readonly_repo"


@pytest.mark.asyncio
async def test_approval_tool_records_rollback_and_approval_events(monkeypatch):
    fetch_calls = []
    events = []

    async def fake_fetchrow(sql, *args):
        fetch_calls.append(sql)
        if "INSERT INTO tool_calls" in sql:
            return {"id": "tool-call-id"}
        if "INSERT INTO rollback_plans" in sql:
            return {"id": "rollback-plan-id"}
        return {"id": "approval-id"}

    async def fake_execute(*args):
        return "OK"

    async def fake_event(task_id, event_type, actor, summary, payload=None):
        events.append({"task_id": task_id, "event_type": event_type, "payload": payload or {}})

    monkeypatch.setattr(tools, "fetchrow", fake_fetchrow)
    monkeypatch.setattr(tools, "execute", fake_execute)
    monkeypatch.setattr(tools, "event", fake_event)

    output = await tools.call_tool(task(environment="production", risk_level="high"), "github.merge_pr", {})

    assert output["status"] == "approval_required"
    assert "INSERT INTO tool_calls" in fetch_calls[0]
    assert [event["event_type"] for event in events] == ["rollback.plan_created", "approval.requested"]
    assert events[0]["payload"]["rollback_plan_id"] == "rollback-plan-id"


@pytest.mark.asyncio
async def test_tool_call_persistence_redacts_secret_like_inputs(monkeypatch):
    fetch_calls = []
    execute_calls = []

    async def fake_fetchrow(sql, *args):
        fetch_calls.append({"sql": sql, "args": args})
        if "INSERT INTO tool_calls" in sql:
            return {"id": "tool-call-id"}
        if "INSERT INTO rollback_plans" in sql:
            return {"id": "rollback-plan-id"}
        return {"id": "unused"}

    async def fake_execute(*args):
        execute_calls.append(args)
        return "OK"

    async def fake_event(*args, **kwargs):
        return None

    monkeypatch.setattr(tools, "fetchrow", fake_fetchrow)
    monkeypatch.setattr(tools, "execute", fake_execute)
    monkeypatch.setattr(tools, "event", fake_event)
    provider_like_secret = "sk-" + "abcdefghijklmnopqrstuvwxyz"
    short_provider_secret = "sk-" + "secretsecretsecret"

    await tools.call_tool(
        task(),
        "github.commit_file",
        {"path": "demo.html", "message": f"use {provider_like_secret}", "apiKey": short_provider_secret},
    )

    persisted = json.loads(fetch_calls[0]["args"][6])
    rollback_plan = json.loads(fetch_calls[1]["args"][3])
    output = json.loads(execute_calls[-1][1])
    assert persisted["apiKey"] == "[redacted]"
    assert persisted["message"] == "use [redacted]"
    assert rollback_plan["input"]["apiKey"] == "[redacted]"
    assert output["input"]["message"] == "use [redacted]"


@pytest.mark.asyncio
async def test_file_artifact_redacts_secret_like_input(monkeypatch, tmp_path):
    async def fake_execute(*args):
        return "OK"

    monkeypatch.setattr(tools, "execute", fake_execute)
    monkeypatch.setattr(tools, "ARTIFACT_DIR", tmp_path)
    provider_like_secret = "sk-" + "abcdefghijklmnopqrstuvwxyz"
    short_provider_secret = "sk-" + "secretsecretsecret"

    result = await tools.execute_mocked_tool(
        task(),
        "file.write",
        {"artifact_type": "html", "title": f"<b>{provider_like_secret}</b>", "apiKey": short_provider_secret},
    )

    html = (tmp_path / result["name"]).read_text(encoding="utf-8")
    assert provider_like_secret not in html
    assert short_provider_secret not in html
    assert "&lt;b&gt;[redacted]&lt;/b&gt;" in html
