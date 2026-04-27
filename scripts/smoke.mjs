const API_BASE = process.env.API_BASE ?? "http://localhost:3001";
const authHeaders = process.env.AGENT_API_TOKEN ? { authorization: `Bearer ${process.env.AGENT_API_TOKEN}` } : {};

async function api(path, init) {
  const headers = init?.body
    ? { "content-type": "application/json", ...authHeaders, ...(init?.headers ?? {}) }
    : { ...authHeaders, ...(init?.headers ?? {}) };
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  if (!response.ok) {
    throw new Error(`${response.status} ${path}: ${text}`);
  }
  return body;
}

async function main() {
  console.log(`Smoke test against ${API_BASE}`);
  const health = await api("/health");
  console.log("health", health.ok ? "ok" : "failed");

  const task = await api("/tasks", {
    method: "POST",
    body: JSON.stringify({
      title: "Smoke: enterprise agent vertical slice",
      description: "Create task, execute runtime, write events, tool calls, memories, skills, rollback plans, and artifacts.",
      environment: "test",
      riskLevel: "low",
      permissionMode: "workspace_write"
    })
  });
  console.log("task", task.id);

  const run = await api(`/tasks/${task.id}/execute`, { method: "POST" });
  console.log("run", run.status);

  const detail = await api(`/tasks/${task.id}`);
  const eventTypes = new Set(detail.events.map((event) => event.event_type));
  const checks = {
    completed: detail.task.status === "completed",
    events: detail.events.length >= 8,
    replayCriticalEvents: ["memory.used", "skill.used", "rollback.plan_created"].every((eventType) => eventTypes.has(eventType)),
    toolCalls: detail.toolCalls.length >= 2,
    memories: detail.memories.length >= 3,
    skillVersions: detail.skillVersions.length >= 1,
    rollbackPlans: detail.rollbackPlans.length >= 1,
    artifacts: detail.artifacts.length >= 1
  };
  console.log(checks);

  const failed = Object.entries(checks).filter(([, ok]) => !ok);
  if (failed.length) {
    throw new Error(`Smoke failed: ${failed.map(([name]) => name).join(", ")}`);
  }

  const rollbackDryRun = await api(`/rollback-plans/${detail.rollbackPlans[0].id}/dry-run`);
  if (rollbackDryRun.mode !== "dry_run" || !rollbackDryRun.strategy) {
    throw new Error("Smoke failed: rollback dry-run did not return a structured preview");
  }
  const auditCsv = await api(`/audit/events?task_id=${task.id}&event_type=rollback.dry_run&format=csv`);
  if (auditCsv.format !== "csv" || !auditCsv.csv.includes("rollback.dry_run")) {
    throw new Error("Smoke failed: rollback dry-run was not audit-visible");
  }
  const replay = await api(`/tasks/${task.id}/replay`);
  if (!replay.integrity?.ok) {
    throw new Error(`Smoke failed: replay integrity missing ${JSON.stringify(replay.integrity?.missing_core_events ?? [])}`);
  }
  if (!detail.memories.some((memory) => memory.metadata?.embedding_provider === "deterministic-local-fallback")) {
    throw new Error("Smoke failed: generated memories did not record embedding fallback metadata");
  }

  const skills = await api("/skills");
  if (!skills.skills.length) {
    throw new Error("Smoke failed: no skills returned");
  }
  const skillDetail = await api(`/skills/${skills.skills[0].id}`);
  if (!skillDetail.versions.length) {
    throw new Error("Smoke failed: skill detail missing versions");
  }

  const session = await api("/sessions", {
    method: "POST",
    body: JSON.stringify({ title: "Smoke session", scope: "global" })
  });
  console.log("session", session.id);

  const message = await api(`/sessions/${session.id}/messages`, {
    method: "POST",
    body: JSON.stringify({
      role: "user",
      content: "Smoke session message should create and execute a linked task",
      createTask: true,
      execute: true
    })
  });
  if (!message.taskId) {
    throw new Error("Smoke failed: session message did not create task");
  }

  const sessionDetail = await api(`/sessions/${session.id}`);
  if (sessionDetail.messages.length < 1 || sessionDetail.tasks.length < 1) {
    throw new Error("Smoke failed: session detail missing message or task");
  }
  const sessionMemories = await api(`/memories?sessionId=${session.id}&scope=session`);
  if (sessionMemories.memories.length < 1) {
    throw new Error("Smoke failed: session-scoped memories were not queryable");
  }

  console.log("Smoke test passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
