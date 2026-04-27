from app.tools import TOOL_MANIFESTS, blocks_execution_without_rollback, manifest, requires_approval


def task(environment="test", risk_level="low", permission_mode="workspace_write"):
    return {
        "id": "task-id",
        "environment": environment,
        "risk_level": risk_level,
        "permission_mode": permission_mode,
    }


def test_test_low_risk_tool_runs_automatically():
    required, reason = requires_approval(task(), TOOL_MANIFESTS["file.write"])
    assert required is False
    assert "automatic" in reason


def test_production_high_risk_tool_requires_approval():
    required, reason = requires_approval(task(environment="production", risk_level="high"), TOOL_MANIFESTS["github.merge_pr"])
    assert required is True
    assert "production" in reason


def test_read_only_blocks_side_effect_tool():
    required, reason = requires_approval(task(permission_mode="read_only"), TOOL_MANIFESTS["file.write"])
    assert required is True
    assert "read_only" in reason


def test_high_risk_tool_without_rollback_is_policy_blocked():
    blocked, reason = blocks_execution_without_rollback(
        task(environment="production", risk_level="high"),
        manifest("security", "high", "production", "none", "Unsafe production action"),
    )

    assert blocked is True
    assert "rollback_strategy" in reason


def test_production_task_can_reach_approval_for_read_only_tool_without_rollback():
    blocked, reason = blocks_execution_without_rollback(
        task(environment="production", risk_level="high"),
        TOOL_MANIFESTS["mock.analyze"],
    )

    assert blocked is False
    assert "satisfies" in reason


def test_production_task_does_not_require_approval_for_no_side_effect_tool():
    required, reason = requires_approval(task(environment="production", risk_level="high"), TOOL_MANIFESTS["mock.analyze"])

    assert required is False
    assert "automatic" in reason
