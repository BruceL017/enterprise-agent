const API_BASE = process.env.API_BASE ?? "http://localhost:3001";
const authHeaders = process.env.AGENT_API_TOKEN ? { authorization: `Bearer ${process.env.AGENT_API_TOKEN}` } : {};

async function api(path, init) {
  const headers = init?.body
    ? { "content-type": "application/json", ...authHeaders, ...(init?.headers ?? {}) }
    : { ...authHeaders, ...(init?.headers ?? {}) };
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  if (!response.ok) throw new Error(`${response.status} ${path}: ${text}`);
  return body;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function runTask(name, title, description) {
  const task = await api("/tasks", {
    method: "POST",
    body: JSON.stringify({ title, description, environment: "test", riskLevel: "low", permissionMode: "workspace_write" })
  });
  const run = await api(`/tasks/${task.id}/execute`, { method: "POST" });
  assert(run.status === "completed", `${name} did not complete: ${run.status}`);
  const detail = await api(`/tasks/${task.id}`);
  const replay = await api(`/tasks/${task.id}/replay`);
  assert(replay.integrity?.ok === true, `${name} replay integrity failed`);
  assert(detail.events.some((event) => event.event_type === "task.completed"), `${name} missing task.completed event`);
  return detail;
}

async function approveUntilCompleted(taskId, maxApprovals = 8) {
  for (let index = 0; index < maxApprovals; index += 1) {
    const detail = await api(`/tasks/${taskId}`);
    if (detail.task.status === "completed") return detail;
    const pending = detail.approvals.find((approval) => approval.status === "pending");
    assert(pending, `task ${taskId} has no pending approval while status is ${detail.task.status}`);
    await api(`/approvals/${pending.id}/decide`, {
      method: "POST",
      body: JSON.stringify({ status: "approved" })
    });
  }
  return api(`/tasks/${taskId}`);
}

function toolNames(detail) {
  return new Set(detail.toolCalls.map((call) => call.tool_name));
}

async function main() {
  console.log(`Workflow acceptance against ${API_BASE}`);
  const ops = await api("/ops/health");
  assert(ops.ok === true, "ops health failed before workflow acceptance");

  const bugfix = await runTask(
    "bugfix",
    "回忆上周测试 bug，读取最新模块 SOP，修复 bug 并生成 HTML 演示",
    "Need bug history, SOP, GitHub mock branch/commit and an HTML demo artifact."
  );
  const bugfixTools = toolNames(bugfix);
  assert(bugfixTools.has("github.create_branch") && bugfixTools.has("github.commit_file") && bugfixTools.has("file.write"), "bugfix workflow missing GitHub/artifact tools");
  assert(bugfix.artifacts.length >= 1, "bugfix workflow missing artifact");

  const larkReport = await runTask(
    "competitive-report",
    "利用指定 Skills 生成竞品调研报告并写入 Lark 文档",
    "Create a competitive research report and publish it through the Lark document adapter."
  );
  assert(toolNames(larkReport).has("lark.write_doc"), "competitive report missing lark.write_doc");

  const subagents = await runTask(
    "subagents",
    "调用 subagents 从运营、产品、开发三个视角生成当前产品策略的反方观点并汇总",
    "Use operations, product and engineering subagents to challenge the current product strategy."
  );
  const subagentRoles = new Set(subagents.task.result.subagents.map((agent) => agent.role));
  assert(["operations", "product", "engineering"].every((role) => subagentRoles.has(role)), "subagent workflow missing required roles");

  const skillUpdate = await runTask(
    "skill-update",
    "更新全部 Skills 并返回每个 Skill 的更新状态、版本变化和失败原因",
    "Exercise the Skill/SOP self-evolution loop and return version status."
  );
  assert(skillUpdate.skillVersions.length >= 1, "skill update workflow did not create skill version");

  const supabaseTest = await runTask(
    "supabase-test-sql",
    "Supabase test SQL execute data workflow",
    "Execute a safe test SQL write, generate reverse SQL, and keep rollback/audit records."
  );
  assert(toolNames(supabaseTest).has("supabase.execute_test_sql"), "Supabase test SQL workflow did not auto-execute test SQL");
  assert(supabaseTest.rollbackPlans.length >= 1, "Supabase test SQL workflow missing rollback plan");

  const productionSql = await api("/tasks", {
    method: "POST",
    body: JSON.stringify({
      title: "Supabase production SQL approval workflow",
      description: "Production SQL must be approval-gated, resumed from persisted plan_state, audited, and rollback-ready.",
      environment: "production",
      riskLevel: "high",
      permissionMode: "workspace_write"
    })
  });
  const productionRun = await api(`/tasks/${productionSql.id}/execute`, { method: "POST" });
  assert(productionRun.status === "waiting_approval", "production SQL workflow did not stop for approval");
  const productionCompleted = await approveUntilCompleted(productionSql.id);
  assert(productionCompleted.task.status === "completed", "production SQL workflow did not complete after approvals");
  assert(toolNames(productionCompleted).has("supabase.request_production_sql_approval"), "production SQL workflow missing approval tool");
  assert(productionCompleted.events.some((event) => event.event_type === "approval.resumed"), "production SQL workflow missing approval resume event");

  const mcpWorkflow = await runTask(
    "mcp-safe-call",
    "MCP safety call audit workflow",
    "Use the allowlisted MCP safety tool so audit and replay capture the external-tool boundary."
  );
  assert(toolNames(mcpWorkflow).has("mcp.call_tool"), "MCP workflow missing mcp.call_tool");
  assert(mcpWorkflow.events.some((event) => event.event_type === "tool.result"), "MCP workflow missing tool result events");

  const rollback = await runTask(
    "rollback",
    "回滚上一个 Skill/SOP/Workflow/Artifact 版本",
    "Create a rollback-ready artifact and Skill/SOP update, then validate dry-run and execute rollback paths."
  );
  const rollbackPlan = rollback.rollbackPlans[0];
  assert(rollbackPlan, "rollback workflow missing rollback plan");
  const dryRun = await api(`/rollback-plans/${rollbackPlan.id}/dry-run`);
  assert(dryRun.mode === "dry_run", "rollback dry-run failed");
  const executed = await api(`/rollback-plans/${rollbackPlan.id}/execute`, { method: "POST" });
  assert(executed.mode === "compensating_rollback" || executed.ok === true, "rollback execute failed");

  const skills = await api("/skills");
  const targetSkill = skills.skills.find((skill) => Number(skill.active_version) > 1) ?? skills.skills[0];
  assert(targetSkill, "no skill available for rollback acceptance");
  if (Number(targetSkill.active_version) > 1) {
    const diff = await api(`/skills/${targetSkill.id}/versions/${targetSkill.active_version}/diff`);
    assert(diff.diff, "skill diff missing");
    const rolledBack = await api(`/skills/${targetSkill.id}/rollback`, {
      method: "POST",
      body: JSON.stringify({ targetVersion: Number(targetSkill.active_version) - 1 })
    });
    assert(rolledBack.ok === true, "skill rollback failed");
  }

  const providerStats = await api("/providers/stats");
  assert(Array.isArray(providerStats.providers), "provider stats missing providers array");
  const debug = await api(`/tool-calls/${bugfix.toolCalls[0].id}/debug`);
  assert(debug.policyDecision && debug.debug, "tool-call debug missing policy/debug payload");

  console.log("Workflow acceptance passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
