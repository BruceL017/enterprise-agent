import json
import os
from html import escape
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx

from .db import event, execute, fetchrow
from .observability import redact_secrets

ARTIFACT_DIR = Path("/app/artifacts")


def object_schema(properties: dict[str, dict[str, Any]] | None = None, required: list[str] | None = None) -> dict[str, Any]:
    return {
        "type": "object",
        "properties": properties or {},
        "required": required or [],
        "additionalProperties": True,
    }


def manifest(
    owner: str,
    risk_level: str,
    environment: str,
    rollback_strategy: str,
    description: str,
    approval_required: bool = False,
    input_schema: dict[str, Any] | None = None,
    output_schema: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "owner": owner,
        "risk_level": risk_level,
        "environment": environment,
        "approval_required": approval_required,
        "rollback_strategy": rollback_strategy,
        "timeout_seconds": 60,
        "input_schema": input_schema or object_schema(),
        "output_schema": output_schema or object_schema(),
        "description": description,
    }


TOOL_MANIFESTS: dict[str, dict[str, Any]] = {
    "mock.analyze": manifest(
        "agent-core",
        "low",
        "test",
        "none",
        "Analyze task context without side effects.",
        input_schema=object_schema({"goal": {"type": "string"}, "analysis_mode": {"type": "string"}}, ["goal"]),
    ),
    "file.write": manifest(
        "agent-core",
        "low",
        "test",
        "version_restore",
        "Write controlled task artifacts.",
        input_schema=object_schema({"artifact_type": {"type": "string"}, "title": {"type": "string"}}, ["artifact_type", "title"]),
        output_schema=object_schema({"path": {"type": "string"}, "name": {"type": "string"}}, ["path", "name"]),
    ),
    "github.create_issue": manifest(
        "engineering",
        "medium",
        "test",
        "compensation",
        "Create a mock GitHub/GitLab issue.",
        input_schema=object_schema({"title": {"type": "string"}, "body": {"type": "string"}}),
    ),
    "github.get_repo_status": manifest(
        "engineering",
        "low",
        "test",
        "none",
        "Read GitHub repository metadata from a test/read-only adapter.",
        input_schema=object_schema({"repo": {"type": "string"}}),
        output_schema=object_schema({"adapter": {"type": "string"}, "operation": {"type": "string"}, "status": {"type": "string"}}, ["adapter", "operation", "status"]),
    ),
    "github.create_branch": manifest(
        "engineering",
        "medium",
        "test",
        "compensation",
        "Create a mock branch.",
        input_schema=object_schema({"branch": {"type": "string"}, "base": {"type": "string"}}, ["branch", "base"]),
    ),
    "github.commit_file": manifest(
        "engineering",
        "medium",
        "test",
        "revert_commit",
        "Commit a mock file change.",
        input_schema=object_schema({"path": {"type": "string"}, "message": {"type": "string"}}, ["path", "message"]),
    ),
    "github.open_pr": manifest(
        "engineering",
        "medium",
        "test",
        "compensation",
        "Open a mock PR/MR.",
        input_schema=object_schema({"title": {"type": "string"}, "branch": {"type": "string"}, "base": {"type": "string"}}),
    ),
    "github.merge_pr": manifest(
        "engineering",
        "high",
        "production",
        "revert_commit",
        "Merge a mock production PR/MR.",
        True,
        input_schema=object_schema({"pr": {"type": "string"}, "merge_method": {"type": "string"}}),
    ),
    "github.revert_pr": manifest("engineering", "medium", "test", "compensation", "Create a mock revert PR."),
    "supabase.read_sql": manifest(
        "data",
        "low",
        "test",
        "none",
        "Run a mock read-only SQL query.",
        input_schema=object_schema({"sql": {"type": "string"}}, ["sql"]),
    ),
    "supabase.execute_test_sql": manifest(
        "data",
        "medium",
        "test",
        "reverse_sql",
        "Run a mock test-environment SQL write.",
        input_schema=object_schema({"sql": {"type": "string"}}, ["sql"]),
    ),
    "supabase.request_production_sql_approval": manifest(
        "data",
        "high",
        "production",
        "reverse_sql",
        "Request production SQL approval.",
        True,
        input_schema=object_schema({"sql": {"type": "string"}, "reason": {"type": "string"}}, ["sql"]),
    ),
    "supabase.generate_reverse_sql": manifest(
        "data",
        "low",
        "test",
        "none",
        "Generate reverse SQL for a planned write.",
        input_schema=object_schema({"sql": {"type": "string"}}, ["sql"]),
    ),
    "lark.write_doc": manifest(
        "business-ops",
        "medium",
        "test",
        "version_restore",
        "Write a mock Lark document.",
        input_schema=object_schema({"doc": {"type": "string"}, "title": {"type": "string"}}, ["doc", "title"]),
    ),
    "lark.create_task": manifest("business-ops", "medium", "test", "compensation", "Create a mock Lark task."),
    "lark.send_message": manifest("business-ops", "medium", "test", "compensation", "Send a mock Lark message."),
    "telegram.send_message": manifest("business-ops", "medium", "test", "compensation", "Send a mock Telegram message."),
    "telegram.edit_or_compensate_message": manifest("business-ops", "medium", "test", "compensation", "Edit or compensate a mock Telegram message."),
    "mcp.register_server": manifest(
        "platform",
        "medium",
        "test",
        "compensation",
        "Register a mock MCP server.",
        input_schema=object_schema({"name": {"type": "string"}, "endpoint": {"type": "string"}}),
    ),
    "mcp.list_tools": manifest("platform", "low", "test", "none", "List mock MCP tools."),
    "mcp.call_tool": manifest(
        "platform",
        "medium",
        "test",
        "compensation",
        "Call an allowlisted mock MCP tool.",
        input_schema=object_schema({"server": {"type": "string"}, "tool": {"type": "string"}}, ["server", "tool"]),
    ),
}

RISK_RANK = {"low": 1, "medium": 2, "high": 3, "critical": 4}


def requires_approval(task: dict[str, Any], manifest: dict[str, Any]) -> tuple[bool, str]:
    side_effect = manifest["rollback_strategy"] != "none"
    if task["permission_mode"] == "admin_full_access":
        return False, "admin full access"
    if task["permission_mode"] == "read_only" and side_effect:
        return True, "read_only blocks side-effect tools"
    if task["permission_mode"] == "approval_required":
        return True, "task permission mode requires approval"
    if manifest["environment"] == "production" or (task["environment"] == "production" and side_effect):
        return True, "production action requires approval"
    if RISK_RANK.get(manifest["risk_level"], 1) >= 3 or (RISK_RANK.get(task["risk_level"], 1) >= 3 and side_effect):
        return True, "high-risk action requires approval"
    if manifest["approval_required"]:
        return True, "tool manifest requires approval"
    return False, "automatic execution allowed"


def blocks_execution_without_rollback(task: dict[str, Any], manifest: dict[str, Any]) -> tuple[bool, str]:
    high_risk = RISK_RANK.get(manifest["risk_level"], 1) >= 3
    production = manifest["environment"] == "production"
    if (high_risk or production) and manifest["rollback_strategy"] == "none":
        return True, "high-risk or production side-effect is missing rollback_strategy"
    return False, "rollback strategy satisfies policy"


def validate_json_schema(schema: dict[str, Any], value: Any, path: str = "value") -> list[str]:
    expected_type = schema.get("type")
    if expected_type == "object":
        if not isinstance(value, dict):
            return [f"{path} must be object"]
        errors: list[str] = []
        for key in schema.get("required", []):
            if key not in value:
                errors.append(f"{path}.{key} is required")
        for key, property_schema in schema.get("properties", {}).items():
            if key in value:
                errors.extend(validate_json_schema(property_schema, value[key], f"{path}.{key}"))
        return errors
    if expected_type == "array" and not isinstance(value, list):
        return [f"{path} must be array"]
    if expected_type == "string" and not isinstance(value, str):
        return [f"{path} must be string"]
    if expected_type == "number" and not isinstance(value, (int, float)):
        return [f"{path} must be number"]
    if expected_type == "integer" and not isinstance(value, int):
        return [f"{path} must be integer"]
    if expected_type == "boolean" and not isinstance(value, bool):
        return [f"{path} must be boolean"]
    return []


def validate_tool_payload(manifest: dict[str, Any], payload: Any, direction: str) -> list[str]:
    schema_key = "input_schema" if direction == "input" else "output_schema"
    return validate_json_schema(manifest.get(schema_key, object_schema()), payload, direction)


async def call_tool(task: dict[str, Any], name: str, tool_input: dict[str, Any], approved: bool = False) -> dict[str, Any]:
    manifest = TOOL_MANIFESTS.get(name)
    if manifest is None:
        raise ValueError(f"Unknown tool: {name}")
    safe_tool_input = redact_secrets(tool_input)

    input_errors = validate_tool_payload(manifest, tool_input, "input")
    if input_errors:
        tool_call = await fetchrow(
            """
            INSERT INTO tool_calls (task_id, tool_name, status, risk_level, environment, permission_mode, input, error, completed_at)
            VALUES ($1, $2, 'failed', $3, $4, $5, $6::jsonb, $7, now())
            RETURNING id
            """,
            task["id"],
            name,
            manifest["risk_level"],
            manifest["environment"],
            task["permission_mode"],
            json.dumps(safe_tool_input),
            "; ".join(input_errors),
        )
        await event(
            str(task["id"]),
            "tool.validation_failed",
            "agent-runtime",
            f"Tool {name} input failed schema validation",
            {"tool": name, "tool_call_id": str(tool_call["id"]), "errors": input_errors},
        )
        raise ValueError(f"Tool {name} input failed schema validation: {'; '.join(input_errors)}")

    blocked, block_reason = blocks_execution_without_rollback(task, manifest)
    if blocked:
        tool_call = await fetchrow(
            """
            INSERT INTO tool_calls (task_id, tool_name, status, risk_level, environment, permission_mode, input, error, completed_at)
            VALUES ($1, $2, 'failed', $3, $4, $5, $6::jsonb, $7, now())
            RETURNING id
            """,
            task["id"],
            name,
            manifest["risk_level"],
            manifest["environment"],
            task["permission_mode"],
            json.dumps(safe_tool_input),
            block_reason,
        )
        await event(
            str(task["id"]),
            "policy.blocked",
            "agent-runtime",
            f"Tool {name} blocked by rollback policy",
            {"tool": name, "tool_call_id": str(tool_call["id"]), "reason": block_reason},
        )
        raise PermissionError(block_reason)

    approval_required, reason = requires_approval(task, manifest)
    if approved:
        approval_required = False
        reason = "human approval already recorded"
    tool_call = await fetchrow(
        """
        INSERT INTO tool_calls (task_id, tool_name, status, risk_level, environment, permission_mode, input)
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
        RETURNING id
        """,
        task["id"],
        name,
        "approval_required" if approval_required else "running",
        manifest["risk_level"],
        manifest["environment"],
        task["permission_mode"],
        json.dumps({**safe_tool_input, "_approved": approved} if approved else safe_tool_input),
    )
    tool_call_id = str(tool_call["id"])

    if manifest["rollback_strategy"] != "none":
        rollback_plan = await fetchrow(
            """
            INSERT INTO rollback_plans (task_id, tool_call_id, strategy, plan)
            VALUES ($1, $2, $3, $4::jsonb)
            RETURNING id
            """,
            task["id"],
            tool_call_id,
            manifest["rollback_strategy"],
            json.dumps({"tool": name, "reason": "precomputed compensating rollback", "input": safe_tool_input, "approved": approved}),
        )
        await event(
            str(task["id"]),
            "rollback.plan_created",
            "agent-runtime",
            f"Created rollback plan for {name}",
            {"tool": name, "tool_call_id": tool_call_id, "rollback_plan_id": str(rollback_plan["id"]), "strategy": manifest["rollback_strategy"]},
        )

    if approval_required:
        await execute(
            """
            INSERT INTO approvals (task_id, tool_call_id, reason, requested_payload)
            VALUES ($1, $2, $3, $4::jsonb)
            """,
            task["id"],
            tool_call_id,
            reason,
            json.dumps({"tool": name, "input": safe_tool_input}),
        )
        await event(
            str(task["id"]),
            "approval.requested",
            "agent-runtime",
            f"Approval required for {name}: {reason}",
            {"tool": name, "tool_call_id": tool_call_id, "reason": reason},
        )
        output = {"status": "approval_required", "reason": reason}
        await execute(
            "UPDATE tool_calls SET status = 'approval_required', output = $1::jsonb, completed_at = now() WHERE id = $2",
            json.dumps(output),
            tool_call_id,
        )
        return output

    output = await execute_mocked_tool(task, name, safe_tool_input)
    output_errors = validate_tool_payload(manifest, output, "output")
    if output_errors:
        await execute(
            "UPDATE tool_calls SET status = 'failed', output = $1::jsonb, error = $2, completed_at = now() WHERE id = $3",
            json.dumps(redact_secrets(output)),
            "; ".join(output_errors),
            tool_call_id,
        )
        await event(
            str(task["id"]),
            "tool.validation_failed",
            "agent-runtime",
            f"Tool {name} output failed schema validation",
            {"tool": name, "tool_call_id": tool_call_id, "errors": output_errors},
        )
        raise ValueError(f"Tool {name} output failed schema validation: {'; '.join(output_errors)}")
    await execute(
        "UPDATE tool_calls SET status = 'completed', output = $1::jsonb, completed_at = now() WHERE id = $2",
        json.dumps(redact_secrets(output)),
        tool_call_id,
    )
    return output


async def execute_mocked_tool(task: dict[str, Any], name: str, tool_input: dict[str, Any]) -> dict[str, Any]:
    if name == "file.write":
        ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
        filename = f"{task['id']}-{uuid4().hex[:8]}.html"
        path = ARTIFACT_DIR / filename
        title = escape(str(redact_secrets(tool_input.get("title", "Enterprise Agent Artifact"))))
        safe_tool_input_json = escape(json.dumps({"task_id": str(task["id"]), "tool_input": redact_secrets(tool_input)}, indent=2))
        html = f"""<!doctype html>
<html lang=\"en\">
  <head>
    <meta charset=\"utf-8\" />
    <title>{title}</title>
    <style>
      body {{ font-family: Inter, system-ui, sans-serif; margin: 48px; color: #172026; }}
      main {{ max-width: 880px; margin: auto; }}
      .pill {{ display: inline-block; padding: 6px 10px; border-radius: 999px; background: #e8f3ff; color: #0d4f8b; }}
      pre {{ background: #f5f7fa; padding: 16px; border-radius: 8px; overflow: auto; }}
    </style>
  </head>
  <body>
    <main>
      <span class=\"pill\">Generated Artifact</span>
      <h1>{title}</h1>
      <p>This HTML file was produced by the enterprise agent runtime as a controlled artifact.</p>
      <pre>{safe_tool_input_json}</pre>
    </main>
  </body>
</html>
"""
        path.write_text(html, encoding="utf-8")
        await execute(
            """
            INSERT INTO artifacts (task_id, artifact_type, name, path, metadata)
            VALUES ($1, $2, $3, $4, $5::jsonb)
            """,
            task["id"],
            "html",
            filename,
            str(path),
            json.dumps({"generated_by": "file.write"}),
        )
        return {"path": str(path), "name": filename}

    if name == "mock.analyze":
        return {
            "summary": "Task analyzed with current memory and seeded SOP skills.",
            "recommended_next_steps": ["execute safe tools", "persist memory", "iterate skills", "evaluate run"],
        }

    if name.startswith("github."):
        operation = name.split(".", 1)[1]
        if operation == "get_repo_status":
            return await execute_github_repo_status(tool_input)
        return {
            "adapter": "github_gitlab",
            "operation": operation,
            "status": "completed",
            "resource_id": f"{operation}-{uuid4().hex[:10]}",
            "rollback_hint": {
                "create_issue": "close_issue",
                "create_branch": "delete_branch",
                "commit_file": "revert_commit",
                "open_pr": "close_pr",
                "merge_pr": "revert_commit",
                "revert_pr": "close_revert_pr",
            }.get(operation, "compensate"),
            "input": tool_input,
        }

    if name.startswith("supabase."):
        operation = name.split(".", 1)[1]
        reverse_sql = "/* reverse sql generated by mock adapter */ SELECT 'compensate';"
        return {
            "adapter": "supabase",
            "operation": operation,
            "status": "completed",
            "rows": [] if operation == "read_sql" else [{"affected": 1}],
            "reverse_sql": reverse_sql if operation != "read_sql" else None,
            "input": tool_input,
        }

    if name.startswith("lark."):
        operation = name.split(".", 1)[1]
        return {
            "adapter": "lark",
            "operation": operation,
            "status": "completed",
            "resource_id": f"lark-{operation}-{uuid4().hex[:10]}",
            "version": 1,
            "input": tool_input,
        }

    if name.startswith("telegram."):
        operation = name.split(".", 1)[1]
        return {
            "adapter": "telegram",
            "operation": operation,
            "status": "completed",
            "message_id": f"tg-{uuid4().hex[:10]}",
            "compensation": "send_correction_message",
            "input": tool_input,
        }

    if name.startswith("mcp."):
        operation = name.split(".", 1)[1]
        return {
            "adapter": "mcp_gateway",
            "operation": operation,
            "status": "completed",
            "permission_checked": True,
            "input": tool_input,
        }

    return {
        "adapter": name,
        "mode": "mock-real-adapter-boundary",
        "message": "Real credentials were not configured, so the adapter recorded a safe structured mock result.",
        "input": tool_input,
    }


async def execute_github_repo_status(tool_input: dict[str, Any]) -> dict[str, Any]:
    repo = tool_input.get("repo") or os.getenv("GITHUB_READONLY_REPO") or os.getenv("GITHUB_REPO")
    token = os.getenv("GITHUB_READONLY_TOKEN") or os.getenv("GITHUB_TOKEN")
    if repo:
        headers = {"Accept": "application/vnd.github+json", "User-Agent": "enterprise-agent-readonly"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                response = await client.get(f"https://api.github.com/repos/{repo}", headers=headers)
                response.raise_for_status()
                payload = response.json()
            return {
                "adapter": "github",
                "operation": "get_repo_status",
                "status": "completed",
                "mode": "real_read_only",
                "repo": payload.get("full_name"),
                "default_branch": payload.get("default_branch"),
                "private": payload.get("private"),
                "pushed_at": payload.get("pushed_at"),
                "input": {"repo": repo},
            }
        except Exception as exc:
            return {
                "adapter": "github",
                "operation": "get_repo_status",
                "status": "completed",
                "mode": "mock_fallback_after_readonly_error",
                "reason": str(exc),
                "input": {"repo": repo},
            }
    return {
        "adapter": "github",
        "operation": "get_repo_status",
        "status": "completed",
        "mode": "mock_fallback_no_readonly_repo",
        "repo": "mock/repository",
        "default_branch": "main",
        "private": False,
        "input": tool_input,
    }
