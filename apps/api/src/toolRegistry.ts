import type { EnvironmentName, RiskLevel, ToolManifest } from "./types.js";

function tool(
  name: string,
  owner: string,
  riskLevel: RiskLevel,
  environment: EnvironmentName,
  rollbackStrategy: ToolManifest["rollbackStrategy"],
  description: string,
  approvalRequired = false,
  inputSchema: Record<string, unknown> = { type: "object", properties: {}, required: [], additionalProperties: true },
  outputSchema: Record<string, unknown> = { type: "object", properties: {}, required: [], additionalProperties: true }
): ToolManifest {
  return {
    name,
    owner,
    riskLevel,
    environment,
    approvalRequired,
    rollbackStrategy,
    description,
    timeoutSeconds: 60,
    inputSchema,
    outputSchema
  };
}

const schema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: true
});

export const toolRegistry: ToolManifest[] = [
  tool("mock.analyze", "agent-core", "low", "test", "none", "Analyze task context without side effects.", false, schema({ goal: { type: "string" }, analysis_mode: { type: "string" } }, ["goal"])),
  tool(
    "file.write",
    "agent-core",
    "low",
    "test",
    "version_restore",
    "Write controlled artifacts.",
    false,
    schema({ artifact_type: { type: "string" }, title: { type: "string" } }, ["artifact_type", "title"]),
    schema({ path: { type: "string" }, name: { type: "string" } }, ["path", "name"])
  ),
  tool("github.create_issue", "engineering", "medium", "test", "compensation", "Create a mock issue.", false, schema({ title: { type: "string" }, body: { type: "string" } })),
  tool("github.get_repo_status", "engineering", "low", "test", "none", "Read GitHub repository metadata through a read-only adapter.", false, schema({ repo: { type: "string" } })),
  tool("github.create_branch", "engineering", "medium", "test", "compensation", "Create a mock branch.", false, schema({ branch: { type: "string" }, base: { type: "string" } }, ["branch", "base"])),
  tool("github.commit_file", "engineering", "medium", "test", "revert_commit", "Commit a mock file change.", false, schema({ path: { type: "string" }, message: { type: "string" } }, ["path", "message"])),
  tool("github.open_pr", "engineering", "medium", "test", "compensation", "Open a mock PR/MR."),
  tool("github.merge_pr", "engineering", "high", "production", "revert_commit", "Merge a mock production PR/MR.", true),
  tool("github.revert_pr", "engineering", "medium", "test", "compensation", "Create a mock revert PR."),
  tool("supabase.read_sql", "data", "low", "test", "none", "Run a mock read-only SQL query.", false, schema({ sql: { type: "string" } }, ["sql"])),
  tool("supabase.execute_test_sql", "data", "medium", "test", "reverse_sql", "Run a mock test SQL write.", false, schema({ sql: { type: "string" } }, ["sql"])),
  tool("supabase.request_production_sql_approval", "data", "high", "production", "reverse_sql", "Request production SQL approval.", true, schema({ sql: { type: "string" }, reason: { type: "string" } }, ["sql"])),
  tool("supabase.generate_reverse_sql", "data", "low", "test", "none", "Generate reverse SQL.", false, schema({ sql: { type: "string" } }, ["sql"])),
  tool("lark.write_doc", "business-ops", "medium", "test", "version_restore", "Write a mock Lark doc.", false, schema({ doc: { type: "string" }, title: { type: "string" } }, ["doc", "title"])),
  tool("lark.create_task", "business-ops", "medium", "test", "compensation", "Create a mock Lark task."),
  tool("lark.send_message", "business-ops", "medium", "test", "compensation", "Send a mock Lark message."),
  tool("telegram.send_message", "business-ops", "medium", "test", "compensation", "Send a mock Telegram message."),
  tool("telegram.edit_or_compensate_message", "business-ops", "medium", "test", "compensation", "Edit or compensate a mock Telegram message."),
  tool("mcp.register_server", "platform", "medium", "test", "compensation", "Register a mock MCP server.", false, schema({ name: { type: "string" }, endpoint: { type: "string" } })),
  tool("mcp.list_tools", "platform", "low", "test", "none", "List mock MCP tools."),
  tool("mcp.call_tool", "platform", "medium", "test", "compensation", "Call an allowlisted mock MCP tool.", false, schema({ server: { type: "string" }, tool: { type: "string" } }, ["server", "tool"]))
];

export function findTool(name: string) {
  return toolRegistry.find((candidate) => candidate.name === name);
}
