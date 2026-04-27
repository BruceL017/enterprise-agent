import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";

const API_BASE = process.env.API_BASE ?? "http://localhost:3001";
const authHeaders = process.env.AGENT_API_TOKEN ? { authorization: `Bearer ${process.env.AGENT_API_TOKEN}` } : {};
const execFile = promisify(execFileCallback);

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

async function waitForOpsHealth(timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    try {
      const health = await api("/ops/health");
      if (health.ok) return health;
      lastError = JSON.stringify(health);
    } catch (error) {
      lastError = String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`ops health did not recover: ${lastError}`);
}

async function createAndRunTask(payload) {
  const task = await api("/tasks", { method: "POST", body: JSON.stringify(payload) });
  const run = await api(`/tasks/${task.id}/execute`, { method: "POST" });
  return { taskId: task.id, run, detail: await api(`/tasks/${task.id}`) };
}

async function approveUntilTerminal(taskId, maxApprovals = 8) {
  for (let index = 0; index < maxApprovals; index += 1) {
    const detail = await api(`/tasks/${taskId}`);
    if (["completed", "failed", "cancelled"].includes(detail.task.status)) return detail;
    const pending = detail.approvals.find((approval) => approval.status === "pending");
    assert(pending, `task ${taskId} is ${detail.task.status} but has no pending approval`);
    await api(`/approvals/${pending.id}/decide`, {
      method: "POST",
      body: JSON.stringify({ status: "approved" })
    });
  }
  return api(`/tasks/${taskId}`);
}

async function main() {
  console.log(`Release candidate check against ${API_BASE}`);
  await waitForOpsHealth();

  const secret = "sk-" + "abcdefghijklmnopqrstuvwxyz123456";
  const secretTask = await api("/tasks", {
    method: "POST",
    body: JSON.stringify({
      title: `RC secret redaction ${secret}`,
      description: `Secret-like values must not reach frontend/event payloads: ${secret}`,
      environment: "test",
      riskLevel: "low",
      permissionMode: "workspace_write"
    })
  });
  const secretDetail = await api(`/tasks/${secretTask.id}`);
  const secretReplay = await api(`/tasks/${secretTask.id}/replay`);
  const secretAudit = await api(`/audit/events?task_id=${secretTask.id}`);
  assert(!JSON.stringify(secretDetail).includes(secret), "secret-like task input leaked through API response");
  assert(!JSON.stringify(secretReplay).includes(secret), "secret-like task input leaked through replay response");
  assert(!JSON.stringify(secretAudit).includes(secret), "secret-like task input leaked through audit response");

  const concurrentRuns = await Promise.all(
    [0, 1, 2].map((index) =>
      createAndRunTask({
        title: `RC concurrent task ${index}`,
        description: "Concurrent smoke task for runtime, DB pool, event log, memory, skill lock, and artifact path.",
        environment: "test",
        riskLevel: "low",
        permissionMode: "workspace_write"
      })
    )
  );
  assert(concurrentRuns.every((run) => run.detail.task.status === "completed"), "one or more concurrent smoke tasks did not complete");

  const prod = await api("/tasks", {
    method: "POST",
    body: JSON.stringify({
      title: "RC production Supabase SQL approval resume",
      description: "Production SQL should create an approval, survive runtime restart, resume from persisted plan_state, and finish after approvals.",
      environment: "production",
      riskLevel: "high",
      permissionMode: "workspace_write"
    })
  });
  const initialRun = await api(`/tasks/${prod.id}/execute`, { method: "POST" });
  assert(initialRun.status === "waiting_approval", `production task did not wait for approval: ${initialRun.status}`);

  await execFile("docker", ["compose", "restart", "agent-runtime"]);
  await waitForOpsHealth();

  const finalDetail = await approveUntilTerminal(prod.id);
  assert(finalDetail.task.status === "completed", `approval resume task ended as ${finalDetail.task.status}`);
  assert(finalDetail.toolCalls.some((call) => call.tool_name === "supabase.request_production_sql_approval"), "production SQL approval tool was not exercised");
  assert(finalDetail.events.some((event) => event.event_type === "approval.resumed"), "approval resume event missing after runtime restart");
  assert(finalDetail.rollbackPlans.length >= 1, "production approval task did not create rollback plans");

  const metrics = await api("/ops/metrics");
  assert(metrics.api && metrics.runtime, "metrics endpoint missing api/runtime payloads");
  console.log("Release candidate check passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
