import pytest

from app.mcp_gateway import call_tool, list_tools, register_server


@pytest.mark.asyncio
async def test_mcp_mock_register_list_and_call():
    registered = await register_server("test-mcp", "stdio://mock", {"mode": "read_only", "trusted": True, "allowed_tools": ["test-mcp.mock_tool"]})
    assert registered["name"] == "test-mcp"
    assert registered["trusted"] is True

    tools = await list_tools("test-mcp")
    assert tools["servers"][0]["tools"][0]["name"] == "test-mcp.mock_tool"

    result = await call_tool("test-mcp", "test-mcp.mock_tool", {"hello": "world"})
    assert result["status"] == "completed"


@pytest.mark.asyncio
async def test_mcp_untrusted_server_is_blocked_by_default():
    registered = await register_server("untrusted-mcp", "stdio://mock", {"mode": "read_only"})
    assert registered["enabled"] is False

    result = await call_tool("untrusted-mcp", "untrusted-mcp.mock_tool", {})

    assert result["status"] == "blocked"
    assert "disabled" in result["reason"]


@pytest.mark.asyncio
async def test_mcp_permission_manifest_blocks_unlisted_tool():
    await register_server("limited-mcp", "stdio://mock", {"mode": "read_only", "trusted": True, "allowed_tools": []})

    result = await call_tool("limited-mcp", "limited-mcp.mock_tool", {})

    assert result["status"] == "blocked"
    assert "permission manifest" in result["reason"]
