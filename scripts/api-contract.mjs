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

async function main() {
  console.log(`API contract test against ${API_BASE}`);
  const health = await api("/health");
  assert(health.ok === true, "health failed");
  const me = await api("/auth/me");
  assert(["admin", "operator", "viewer"].includes(me.role), "auth me failed");
  const opsHealth = await api("/ops/health");
  assert(opsHealth.ok === true, "ops health failed");
  const migrations = await api("/ops/migrations");
  assert(migrations.ok === true, "migration status failed");
  const metrics = await api("/ops/metrics");
  assert(metrics.api && metrics.runtime, "ops metrics missing api/runtime sections");
  const prometheus = await fetch(`${API_BASE}/ops/metrics/prometheus`, { headers: authHeaders });
  const prometheusText = await prometheus.text();
  assert(prometheus.ok && prometheusText.includes("enterprise_agent_api_task_events"), "prometheus metrics failed");

  const providerConfig = await api("/providers/openai/config", {
    method: "POST",
    body: JSON.stringify({ enabled: true, model: "gpt-test-contract", apiKey: "sk-" + "contract-test" })
  });
  assert(providerConfig.secret.startsWith("encrypted:"), "provider secret was not encrypted/masked");
  const providerConfigs = await api("/providers/configs");
  assert(JSON.stringify(providerConfigs).includes("sk-" + "contract-test") === false, "provider config leaked raw secret");
  const providerHealth = await api("/providers/health");
  assert(providerHealth.providers.some((provider) => provider.provider === "openai"), "provider health missing openai");
  const providerStats = await api("/providers/stats");
  assert(Array.isArray(providerStats.providers), "provider stats failed");

  const session = await api("/sessions", {
    method: "POST",
    body: JSON.stringify({ title: "API contract session", scope: "global" })
  });
  assert(session.id, "session create failed");

  const message = await api(`/sessions/${session.id}/messages`, {
    method: "POST",
    body: JSON.stringify({
      role: "user",
      content: "API contract should create linked task with memory, skill, replay, rollback",
      createTask: true,
      execute: true
    })
  });
  assert(message.taskId, "message did not create task");

  const [sessionDetail, taskDetail, replay] = await Promise.all([
    api(`/sessions/${session.id}`),
    api(`/tasks/${message.taskId}`),
    api(`/tasks/${message.taskId}/replay`)
  ]);
  assert(sessionDetail.messages.length >= 1, "session messages missing");
  assert(sessionDetail.tasks.length >= 1, "session linked tasks missing");
  assert(taskDetail.task.status === "completed", "task did not complete");
  assert(replay.integrity?.ok === true, `replay integrity failed: ${JSON.stringify(replay.integrity)}`);

  const stream = await fetch(`${API_BASE}/tasks/${message.taskId}/events/stream?once=true`, {
    headers: authHeaders
  });
  const streamText = await stream.text();
  assert(streamText.includes("event:"), "SSE task event stream returned no events");

  const sessionMemories = await api(`/memories?sessionId=${session.id}&scope=session&type=episodic`);
  assert(sessionMemories.memories.length >= 1, "session-scoped episodic memory missing");

  const skills = await api("/skills");
  assert(skills.skills.length >= 1, "skills missing");
  const skillDetail = await api(`/skills/${skills.skills[0].id}`);
  assert(skillDetail.versions.length >= 1, "skill versions missing");
  const skillDiff = await api(`/skills/${skills.skills[0].id}/versions/${skillDetail.versions[0].version}/diff`);
  assert(skillDiff.diff, "skill diff missing");

  const rollbackPlan = taskDetail.rollbackPlans[0];
  assert(rollbackPlan, "rollback plan missing");
  const dryRun = await api(`/rollback-plans/${rollbackPlan.id}/dry-run`);
  assert(dryRun.mode === "dry_run", "rollback dry-run failed");
  const debug = await api(`/tool-calls/${taskDetail.toolCalls[0].id}/debug`);
  assert(debug.policyDecision && debug.debug, "tool-call debug failed");

  const audit = await api(`/audit/events?task_id=${message.taskId}&event_type=rollback.dry_run&format=csv`);
  assert(audit.csv.includes("rollback.dry_run"), "audit CSV missing rollback dry-run");

  console.log("API contract test passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
