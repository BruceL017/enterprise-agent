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
  console.log(`Real provider smoke against ${API_BASE}`);
  const health = await api("/ops/health");
  assert(health.ok === true, "ops health is not ok before real provider smoke");

  const task = await api("/tasks", {
    method: "POST",
    body: JSON.stringify({
      title: "Real provider smoke: plan with tool calling",
      description:
        "Use the available tool-calling interface. Create a safe plan with mock.analyze and file.write only, then complete the task in the test environment.",
      environment: "test",
      riskLevel: "low",
      permissionMode: "workspace_write"
    })
  });
  const run = await api(`/tasks/${task.id}/execute`, { method: "POST" });
  assert(run.status === "completed", `real provider task did not complete: ${run.status}`);

  const detail = await api(`/tasks/${task.id}`);
  const replay = await api(`/tasks/${task.id}/replay`);
  const planEvent = detail.events.find((event) => event.event_type === "plan.created");
  const providerEvent = detail.events.find((event) => event.event_type === "provider.call_completed");
  assert(providerEvent, "real provider call event missing");
  assert(planEvent?.payload?.provider_mode === "real_openai_compatible", `expected real provider plan, got ${planEvent?.payload?.provider_mode}`);
  assert(detail.toolCalls.length >= 1, "real provider plan executed no tools");
  assert(detail.events.some((event) => event.event_type === "task.completed"), "task.completed event missing");
  assert(replay.integrity?.ok === true, `replay integrity failed: ${JSON.stringify(replay.integrity)}`);
  console.log(`Real provider smoke passed: task ${task.id}, tool calls ${detail.toolCalls.length}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
