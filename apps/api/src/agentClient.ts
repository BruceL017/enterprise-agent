export async function executeAgentRun(taskId: string) {
  return postAgent(`/runs/${taskId}/execute`);
}

export async function pauseAgentRun(taskId: string) {
  return postAgent(`/runs/${taskId}/pause`);
}

export async function resumeAgentRun(taskId: string) {
  return postAgent(`/runs/${taskId}/resume`);
}

export async function retryAgentRun(taskId: string) {
  return postAgent(`/runs/${taskId}/retry`);
}

export async function cancelAgentRun(taskId: string) {
  return postAgent(`/runs/${taskId}/cancel`);
}

export async function executeAgentRollback(rollbackPlanId: string) {
  return postAgent(`/rollback-plans/${rollbackPlanId}/execute`);
}

export async function dryRunAgentRollback(rollbackPlanId: string) {
  return getAgent(`/rollback-plans/${rollbackPlanId}/dry-run`);
}

export async function getAgentReplay(taskId: string) {
  return getAgent(`/runs/${taskId}/replay`);
}

export async function getAgentAudit(query = "") {
  return getAgent(`/audit/events${query}`);
}

export async function getAgentProviders() {
  return getAgent("/providers");
}

export async function getAgentMcpTools() {
  return getAgent("/mcp/tools");
}

export async function getAgentMetrics() {
  return getAgent("/metrics");
}

export async function getAgentPrometheusMetrics() {
  return getAgentText("/metrics/prometheus");
}

async function postAgent(path: string, body?: unknown) {
  const baseUrl = process.env.AGENT_RUNTIME_URL ?? "http://localhost:8000";
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Agent runtime failed: ${response.status} ${body}`);
  }

  return response.json();
}

async function getAgent(path: string) {
  const baseUrl = process.env.AGENT_RUNTIME_URL ?? "http://localhost:8000";
  const response = await fetch(`${baseUrl}${path}`);
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Agent runtime failed: ${response.status} ${body}`);
  }
  return response.json();
}

async function getAgentText(path: string) {
  const baseUrl = process.env.AGENT_RUNTIME_URL ?? "http://localhost:8000";
  const response = await fetch(`${baseUrl}${path}`);
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Agent runtime failed: ${response.status} ${body}`);
  }
  return response.text();
}

export async function getAgentHealth() {
  const baseUrl = process.env.AGENT_RUNTIME_URL ?? "http://localhost:8000";
  const response = await fetch(`${baseUrl}/health`);
  if (!response.ok) return { ok: false };
  return response.json();
}
