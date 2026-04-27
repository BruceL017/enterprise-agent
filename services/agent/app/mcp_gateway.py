from __future__ import annotations

from typing import Any

MOCK_MCP_SERVERS: dict[str, dict[str, Any]] = {
    "local-safety-tools": {
        "enabled": True,
        "trusted": True,
        "permissions": {"mode": "read_only", "allowed_tools": ["risk.scan", "artifact.inspect"]},
        "tools": [
            {"name": "risk.scan", "risk_level": "low", "rollback_strategy": "none"},
            {"name": "artifact.inspect", "risk_level": "low", "rollback_strategy": "none"},
        ],
    }
}


async def register_server(name: str, endpoint: str, permissions: dict[str, Any] | None = None) -> dict[str, Any]:
    permission_config = permissions or {"mode": "read_only", "allowed_tools": []}
    tool_name = f"{name}.mock_tool"
    allowed = set(permission_config.get("allowed_tools") or [])
    MOCK_MCP_SERVERS[name] = {
        "enabled": bool(permission_config.get("trusted", False)),
        "endpoint": endpoint,
        "trusted": bool(permission_config.get("trusted", False)),
        "permissions": permission_config,
        "tools": [{"name": tool_name, "risk_level": "low", "rollback_strategy": "none" if tool_name in allowed else "compensation"}],
    }
    return {"name": name, **MOCK_MCP_SERVERS[name]}


async def list_tools(server_name: str | None = None) -> dict[str, Any]:
    servers = {server_name: MOCK_MCP_SERVERS[server_name]} if server_name and server_name in MOCK_MCP_SERVERS else MOCK_MCP_SERVERS
    return {
        "servers": [
            {"name": name, "enabled": config["enabled"], "trusted": config.get("trusted", False), "permissions": config.get("permissions", {}), "tools": config["tools"]}
            for name, config in servers.items()
        ]
    }


async def call_tool(server_name: str, tool_name: str, tool_input: dict[str, Any]) -> dict[str, Any]:
    server = MOCK_MCP_SERVERS.get(server_name)
    if not server or not server["enabled"]:
        return {"status": "blocked", "reason": "MCP server is not registered or disabled"}
    if not server.get("trusted", False):
        return {"status": "blocked", "reason": "MCP server is not trusted"}
    allowed_tools = {tool["name"] for tool in server["tools"]}
    if tool_name not in allowed_tools:
        return {"status": "blocked", "reason": "MCP tool is not allowlisted"}
    permissions = server.get("permissions", {})
    permission_allowed = set(permissions.get("allowed_tools") or [])
    if "allowed_tools" in permissions and tool_name not in permission_allowed:
        return {"status": "blocked", "reason": "MCP permission manifest does not allow this tool"}
    return {"status": "completed", "server": server_name, "tool": tool_name, "input": tool_input}
