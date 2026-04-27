import "dotenv/config";
import cors from "@fastify/cors";
import Fastify from "fastify";
import { z } from "zod";
import { hasRole, requiredRoleFor, resolveAuthContext } from "./auth.js";
import {
  cancelAgentRun,
  dryRunAgentRollback,
  executeAgentRollback,
  executeAgentRun,
  getAgentAudit,
  getAgentHealth,
  getAgentMcpTools,
  getAgentMetrics,
  getAgentPrometheusMetrics,
  getAgentProviders,
  getAgentReplay,
  pauseAgentRun,
  resumeAgentRun,
  retryAgentRun
} from "./agentClient.js";
import { getAdminUserId, query } from "./db.js";
import { decideToolPolicy } from "./policy.js";
import { redactRows, redactSecrets } from "./redaction.js";
import { encryptSecret, maskSecretHint } from "./secrets.js";
import { findTool, toolRegistry } from "./toolRegistry.js";
import type { EnvironmentName, PermissionMode, RiskLevel } from "./types.js";

const app = Fastify({ logger: true });
await app.register(cors, { origin: true });

const publicPaths = new Set(["/health"]);

app.addHook("preHandler", async (request, reply) => {
  if (publicPaths.has(request.routeOptions.url ?? request.url)) return;
  const authorization = Array.isArray(request.headers.authorization) ? request.headers.authorization[0] : request.headers.authorization;
  const auth = resolveAuthContext(authorization);
  if (!auth.authenticated) return reply.code(401).send({ error: "unauthorized", requiredRole: requiredRoleFor(request.method, request.url) });
  const requiredRole = requiredRoleFor(request.method, request.url);
  if (!hasRole(auth.role, requiredRole)) return reply.code(403).send({ error: "forbidden", role: auth.role, requiredRole });
});

const createTaskSchema = z.object({
  title: z.string().min(1),
  description: z.string().default(""),
  environment: z.enum(["test", "production"]).default("test"),
  riskLevel: z.enum(["low", "medium", "high", "critical"]).default("low"),
  permissionMode: z.enum(["read_only", "workspace_write", "approval_required", "admin_full_access"]).default("workspace_write"),
  sessionId: z.string().uuid().optional()
});

const createSessionSchema = z.object({
  title: z.string().min(1).default("Untitled session"),
  scope: z.string().default("global"),
  metadata: z.record(z.unknown()).default({})
});

const createSessionMessageSchema = z.object({
  role: z.enum(["user", "assistant", "system"]).default("user"),
  content: z.string().min(1),
  metadata: z.record(z.unknown()).default({}),
  createTask: z.boolean().default(false),
  execute: z.boolean().default(false)
});

const skillRollbackSchema = z.object({
  targetVersion: z.number().int().positive().optional()
});

const providerConfigSchema = z.object({
  enabled: z.boolean().default(true),
  model: z.string().min(1).optional(),
  apiKey: z.string().min(1).optional(),
  metadata: z.record(z.unknown()).default({})
});

const requiredTables = [
  "tasks",
  "task_events",
  "tool_calls",
  "approvals",
  "rollback_plans",
  "memories",
  "skills",
  "skill_versions",
  "provider_configs",
  "mcp_servers"
];

app.get("/health", async () => {
  const db = await query("SELECT 1 AS ok").then(() => ({ ok: true })).catch((error) => ({ ok: false, error: String(error) }));
  return {
    ok: db.ok,
    service: "enterprise-agent-api",
    db,
    agent: await getAgentHealth().catch(() => ({ ok: false }))
  };
});

app.get("/ops/migrations", async () => {
  const result = await query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = ANY($1::text[])
     ORDER BY table_name`,
    [requiredTables]
  );
  const present = new Set(result.rows.map((row) => row.table_name));
  const missing = requiredTables.filter((table) => !present.has(table));
  const vector = await query("SELECT 1 FROM pg_extension WHERE extname = 'vector'");
  return {
    ok: missing.length === 0 && Boolean(vector.rowCount),
    requiredTables,
    missing,
    pgvector: Boolean(vector.rowCount),
    source: "db/migrations mounted into docker-entrypoint-initdb.d on fresh databases"
  };
});

app.get("/ops/health", async () => {
  const internalToken = process.env.ADMIN_API_TOKEN || process.env.OPERATOR_API_TOKEN || process.env.VIEWER_API_TOKEN;
  const internalHeaders = internalToken ? { authorization: `Bearer ${internalToken}` } : {};
  const [apiDb, agent, migrations, providers, mcp] = await Promise.all([
    query("SELECT 1 AS ok").then(() => ({ ok: true })).catch((error) => ({ ok: false, error: String(error) })),
    getAgentHealth().catch((error) => ({ ok: false, error: String(error) })),
    app.inject({ method: "GET", url: "/ops/migrations", headers: internalHeaders }).then((response) => JSON.parse(response.body)),
    app.inject({ method: "GET", url: "/providers/health", headers: internalHeaders }).then((response) => JSON.parse(response.body)),
    getAgentMcpTools().then((body) => ({ ok: true, ...body })).catch((error) => ({ ok: false, error: String(error) }))
  ]);
  const ok = Boolean(apiDb.ok && agent.ok && migrations.ok);
  return {
    ok,
    api: { ok: true, service: "enterprise-agent-api" },
    db: apiDb,
    runtime: agent,
    migrations,
    providers,
    queue: { ok: true, mode: "inline-runtime-v0" },
    mcp
  };
});

app.get("/ops/metrics", async () => {
  const [runtime, taskStatuses, eventCount, pendingApprovals, plannedRollbacks] = await Promise.all([
    getAgentMetrics().catch((error) => ({ ok: false, error: String(error) })),
    query("SELECT status, count(*)::int AS count FROM tasks GROUP BY status ORDER BY status"),
    query("SELECT count(*)::int AS count FROM task_events"),
    query("SELECT count(*)::int AS count FROM approvals WHERE status = 'pending'"),
    query("SELECT count(*)::int AS count FROM rollback_plans WHERE status = 'planned'")
  ]);
  return {
    api: {
      tasks: Object.fromEntries(taskStatuses.rows.map((row) => [row.status, row.count])),
      task_events: eventCount.rows[0]?.count ?? 0,
      approvals: { pending: pendingApprovals.rows[0]?.count ?? 0 },
      rollback_plans: { planned: plannedRollbacks.rows[0]?.count ?? 0 }
    },
    runtime
  };
});

app.get("/ops/metrics/prometheus", async (_request, reply) => {
  const [runtime, taskStatuses, eventCount, pendingApprovals, plannedRollbacks] = await Promise.all([
    getAgentPrometheusMetrics().catch(() => ""),
    query("SELECT status, count(*)::int AS count FROM tasks GROUP BY status ORDER BY status"),
    query("SELECT count(*)::int AS count FROM task_events"),
    query("SELECT count(*)::int AS count FROM approvals WHERE status = 'pending'"),
    query("SELECT count(*)::int AS count FROM rollback_plans WHERE status = 'planned'")
  ]);
  const lines = [
    "# HELP enterprise_agent_api_task_events Total API-visible task events.",
    "# TYPE enterprise_agent_api_task_events gauge",
    `enterprise_agent_api_task_events ${eventCount.rows[0]?.count ?? 0}`,
    "# HELP enterprise_agent_api_tasks Number of API-visible tasks by status.",
    "# TYPE enterprise_agent_api_tasks gauge",
  ];
  for (const row of taskStatuses.rows) {
    lines.push(`enterprise_agent_api_tasks{status="${row.status}"} ${row.count}`);
  }
  lines.push(`enterprise_agent_api_approvals_pending ${pendingApprovals.rows[0]?.count ?? 0}`);
  lines.push(`enterprise_agent_api_rollback_plans_planned ${plannedRollbacks.rows[0]?.count ?? 0}`);
  reply.type("text/plain");
  return `${lines.join("\n")}\n${runtime}`;
});

app.get("/auth/me", async (request) => {
  const authorization = Array.isArray(request.headers.authorization) ? request.headers.authorization[0] : request.headers.authorization;
  const auth = resolveAuthContext(authorization);
  return { role: auth.role, authenticated: auth.authenticated, expiresAt: auth.expiresAt ?? null, rbac: ["admin", "operator", "viewer"] };
});

app.get("/providers", async () => {
  return getAgentProviders().catch(() => {
    const providers = ["anthropic", "openai", "gemini", "deepseek", "zhipu", "kimi"];
    return {
      providers: providers.map((provider) => ({
        provider,
        configured: Boolean(process.env[`${provider.toUpperCase()}_API_KEY`]),
        status: Boolean(process.env[`${provider.toUpperCase()}_API_KEY`]) ? "configured" : "not_configured"
      }))
    };
  });
});

app.get("/providers/configs", async () => {
  const result = await query(
    "SELECT provider, enabled, model, status, metadata, updated_at FROM provider_configs ORDER BY provider ASC"
  );
  return {
    configs: result.rows.map((row) => {
      const metadata = row.metadata as Record<string, unknown>;
      const encrypted = metadata.encrypted_api_key as { keyHint?: string } | undefined;
      return {
        provider: row.provider,
        enabled: row.enabled,
        model: row.model,
        status: row.status,
        secret: maskSecretHint(encrypted?.keyHint),
        metadata: { ...metadata, encrypted_api_key: undefined },
        updated_at: row.updated_at
      };
    })
  };
});

app.get("/providers/health", async () => {
  const [runtime, configs] = await Promise.all([
    getAgentProviders().catch(() => ({ providers: [] })),
    query("SELECT provider, enabled, model, status, metadata, updated_at FROM provider_configs ORDER BY provider ASC")
  ]);
  const configByProvider = new Map(configs.rows.map((row) => [row.provider, row]));
  const providers = (runtime.providers as Array<Record<string, unknown>>).map((provider) => {
    const name = String(provider.provider);
    const config = configByProvider.get(name);
    return {
      ...provider,
      control_plane_enabled: config?.enabled ?? false,
      control_plane_status: config?.status ?? "not_configured",
      configured_secret: config ? maskSecretHint((config.metadata as Record<string, { keyHint?: string } | undefined>).encrypted_api_key?.keyHint) : "not_configured",
      effective_model: config?.model || provider.default_model
    };
  });
  return { providers };
});

app.get("/providers/stats", async () => {
  const events = await query(
    `SELECT event_type, payload, created_at
     FROM task_events
     WHERE event_type IN ('provider.call_completed', 'provider.fallback')
     ORDER BY created_at DESC
     LIMIT 500`
  );
  const byProvider = new Map<string, { calls: number; fallbacks: number; totalTokens: number; estimatedCostUsd: number; lastSeenAt?: unknown }>();
  for (const row of events.rows) {
    const payload = row.payload as Record<string, unknown>;
    const provider = String(payload.provider ?? "unknown");
    const telemetry = (payload.telemetry ?? {}) as Record<string, unknown>;
    const usage = (telemetry.usage ?? {}) as Record<string, unknown>;
    const current = byProvider.get(provider) ?? { calls: 0, fallbacks: 0, totalTokens: 0, estimatedCostUsd: 0 };
    current.calls += 1;
    if (row.event_type === "provider.fallback") current.fallbacks += 1;
    current.totalTokens += Number(usage.total_tokens ?? 0);
    current.estimatedCostUsd += Number(usage.estimated_cost_usd ?? 0);
    current.lastSeenAt = current.lastSeenAt ?? row.created_at;
    byProvider.set(provider, current);
  }
  return {
    providers: [...byProvider.entries()].map(([provider, stats]) => ({
      provider,
      ...stats,
      estimatedCostUsd: Number(stats.estimatedCostUsd.toFixed(6))
    }))
  };
});

app.post("/providers/:provider/config", async (request, reply) => {
  const provider = (request.params as { provider: string }).provider;
  const body = providerConfigSchema.parse(request.body ?? {});
  const existing = await query("SELECT metadata FROM provider_configs WHERE provider = $1", [provider]);
  const existingMetadata = (existing.rows[0]?.metadata ?? {}) as Record<string, unknown>;
  const sanitizedMetadata = redactSecrets(body.metadata) as Record<string, unknown>;
  const metadata: Record<string, unknown> = {
    ...existingMetadata,
    ...sanitizedMetadata,
    configured_by: "admin@local",
    configured_at: new Date().toISOString()
  };
  if (body.apiKey) {
    metadata.encrypted_api_key = encryptSecret(body.apiKey);
  }
  const model = body.model ?? `${provider}-default`;
  const result = await query(
    `INSERT INTO provider_configs (provider, enabled, model, status, metadata, updated_at)
     VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (provider) DO UPDATE
     SET enabled = excluded.enabled,
         model = excluded.model,
         status = excluded.status,
         metadata = excluded.metadata,
         updated_at = now()
     RETURNING provider, enabled, model, status, metadata, updated_at`,
    [provider, body.enabled, model, body.apiKey || body.enabled ? "configured" : "not_configured", metadata]
  );
  const row = result.rows[0];
  const encrypted = (row.metadata as Record<string, { keyHint?: string } | undefined>).encrypted_api_key;
  reply.code(201);
  return {
    provider: row.provider,
    enabled: row.enabled,
    model: row.model,
    status: row.status,
    secret: maskSecretHint(encrypted?.keyHint),
    updated_at: row.updated_at
  };
});

app.get("/tools", async () => ({ tools: toolRegistry }));

app.get("/tool-calls/:id/debug", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  const result = await query(
    `SELECT tc.*, t.environment AS task_environment, t.risk_level AS task_risk_level, t.permission_mode AS task_permission_mode
     FROM tool_calls tc
     JOIN tasks t ON t.id = tc.task_id
     WHERE tc.id = $1`,
    [id]
  );
  if (!result.rowCount) return reply.code(404).send({ error: "tool call not found" });
  const call = result.rows[0];
  const tool = findTool(call.tool_name);
  const [approvals, rollbackPlans, events] = await Promise.all([
    query("SELECT * FROM approvals WHERE tool_call_id = $1 ORDER BY created_at DESC", [id]),
    query("SELECT * FROM rollback_plans WHERE tool_call_id = $1 ORDER BY created_at DESC", [id]),
    query(
      `SELECT event_type, actor, summary, payload, created_at
       FROM task_events
       WHERE task_id = $1
         AND (payload->>'tool_call_id' = $2 OR payload->>'tool' = $3 OR event_type IN ('tool.called', 'tool.result'))
       ORDER BY created_at ASC`,
      [call.task_id, id, call.tool_name]
    )
  ]);
  const policyDecision = tool
    ? decideToolPolicy({
        tool,
        taskEnvironment: call.task_environment as EnvironmentName,
        taskRiskLevel: call.task_risk_level as RiskLevel,
        permissionMode: call.task_permission_mode as PermissionMode
      })
    : { allowed: false, requiresApproval: false, reason: "unknown tool" };
  const durationMs = call.completed_at && call.started_at ? new Date(call.completed_at).getTime() - new Date(call.started_at).getTime() : null;
  return {
    toolCall: redactSecrets(call),
    manifest: tool ?? null,
    policyDecision,
    approval: approvals.rows[0] ? redactSecrets(approvals.rows[0]) : null,
    approvals: redactRows(approvals.rows),
    rollbackPlans: redactRows(rollbackPlans.rows),
    events: redactRows(events.rows),
    debug: {
      durationMs,
      risk: call.risk_level,
      environment: call.environment,
      status: call.status,
      hasRollbackPlan: rollbackPlans.rows.length > 0,
      approvalStatus: approvals.rows[0]?.status ?? null
    }
  };
});

app.post("/tools/:name/policy-check", async (request) => {
  const tool = findTool((request.params as { name: string }).name);
  if (!tool) return { allowed: false, requiresApproval: false, reason: "unknown tool" };

  const body = z.object({
    environment: z.enum(["test", "production"]).default("test"),
    riskLevel: z.enum(["low", "medium", "high", "critical"]).default(tool.riskLevel),
    permissionMode: z.enum(["read_only", "workspace_write", "approval_required", "admin_full_access"]).default("workspace_write")
  }).parse(request.body ?? {});

  return decideToolPolicy({
    tool,
    taskEnvironment: body.environment,
    taskRiskLevel: body.riskLevel,
    permissionMode: body.permissionMode
  });
});

app.get("/tasks", async () => {
  const result = await query(
    "SELECT id, session_id, title, status, risk_level, environment, permission_mode, created_at, updated_at, completed_at FROM tasks ORDER BY created_at DESC LIMIT 100"
  );
  return { tasks: redactRows(result.rows) };
});

app.post("/tasks", async (request, reply) => {
  const body = createTaskSchema.parse(request.body);
  const safeBody = redactSecrets(body) as typeof body;
  const adminId = await getAdminUserId();
  const result = await query<{ id: string }>(
    `INSERT INTO tasks (title, description, environment, risk_level, permission_mode, created_by, session_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [safeBody.title, safeBody.description, safeBody.environment, safeBody.riskLevel, safeBody.permissionMode, adminId, safeBody.sessionId ?? null]
  );
  const taskId = result.rows[0].id;
  if (safeBody.sessionId) {
    await query(
      "INSERT INTO session_task_links (session_id, task_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [safeBody.sessionId, taskId]
    );
  }
  await query(
    "INSERT INTO task_events (task_id, event_type, actor, summary, payload) VALUES ($1, $2, $3, $4, $5)",
    [taskId, "task.created", "api", "Task created from Web Console/API", safeBody]
  );
  reply.code(201);
  return { id: taskId };
});

app.get("/sessions", async () => {
  const result = await query(
    `SELECT s.*,
      (SELECT count(*)::int FROM session_messages sm WHERE sm.session_id = s.id) AS message_count,
      (SELECT count(*)::int FROM session_task_links stl WHERE stl.session_id = s.id) AS task_count
     FROM sessions s
     ORDER BY s.updated_at DESC
     LIMIT 100`
  );
  return { sessions: result.rows };
});

app.post("/sessions", async (request, reply) => {
  const body = createSessionSchema.parse(request.body ?? {});
  const safeMetadata = redactSecrets(body.metadata) as Record<string, unknown>;
  const adminId = await getAdminUserId();
  const result = await query<{ id: string }>(
    "INSERT INTO sessions (title, scope, created_by, metadata) VALUES ($1, $2, $3, $4) RETURNING id",
    [redactSecrets(body.title), body.scope, adminId, safeMetadata]
  );
  reply.code(201);
  return { id: result.rows[0].id };
});

app.get("/sessions/:id", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  const session = await query("SELECT * FROM sessions WHERE id = $1", [id]);
  if (!session.rowCount) return reply.code(404).send({ error: "session not found" });
  const [messages, tasks, memories] = await Promise.all([
    query("SELECT * FROM session_messages WHERE session_id = $1 ORDER BY created_at ASC", [id]),
    query(
      `SELECT t.*
       FROM tasks t
       JOIN session_task_links stl ON stl.task_id = t.id
       WHERE stl.session_id = $1
       ORDER BY t.created_at DESC`,
      [id]
    ),
    query("SELECT * FROM memories WHERE source_session_id = $1 OR scope = 'global' ORDER BY updated_at DESC NULLS LAST, created_at DESC LIMIT 50", [id])
  ]);
  return { session: redactSecrets(session.rows[0]), messages: redactRows(messages.rows), tasks: redactRows(tasks.rows), memories: redactRows(memories.rows) };
});

app.post("/sessions/:id/messages", async (request, reply) => {
  const sessionId = (request.params as { id: string }).id;
  const session = await query("SELECT id FROM sessions WHERE id = $1", [sessionId]);
  if (!session.rowCount) return reply.code(404).send({ error: "session not found" });
  const body = createSessionMessageSchema.parse(request.body);
  const safeContent = redactSecrets(body.content) as string;
  const safeMetadata = redactSecrets(body.metadata) as Record<string, unknown>;
  const message = await query<{ id: string }>(
    "INSERT INTO session_messages (session_id, role, content, metadata) VALUES ($1, $2, $3, $4) RETURNING id",
    [sessionId, body.role, safeContent, safeMetadata]
  );
  await query("UPDATE sessions SET updated_at = now() WHERE id = $1", [sessionId]);

  let taskId: string | null = null;
  let run: unknown = null;
  if (body.createTask) {
    const createdTask = await query<{ id: string }>(
      `INSERT INTO tasks (title, description, environment, risk_level, permission_mode, created_by, session_id)
       VALUES ($1, $2, 'test', 'low', 'workspace_write', $3, $4)
       RETURNING id`,
      [safeContent.slice(0, 120), safeContent, await getAdminUserId(), sessionId]
    );
    taskId = createdTask.rows[0].id;
    await query("INSERT INTO session_task_links (session_id, task_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [sessionId, taskId]);
    await query("INSERT INTO task_events (task_id, event_type, actor, summary, payload) VALUES ($1, $2, $3, $4, $5)", [
      taskId,
      "task.created_from_session",
      "api",
      "Task created from session message",
      { sessionId, messageId: message.rows[0].id }
    ]);
    if (body.execute) {
      run = await executeAgentRun(taskId);
    }
  }

  reply.code(201);
  return { id: message.rows[0].id, taskId, run };
});

app.post("/sessions/:id/tasks", async (request, reply) => {
  const sessionId = (request.params as { id: string }).id;
  const body = createTaskSchema.extend({ execute: z.boolean().default(false) }).parse({ ...((request.body as object | undefined) ?? {}), sessionId });
  const safeBody = redactSecrets(body) as typeof body;
  const created = await query<{ id: string }>(
    `INSERT INTO tasks (title, description, environment, risk_level, permission_mode, created_by, session_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [safeBody.title, safeBody.description, safeBody.environment, safeBody.riskLevel, safeBody.permissionMode, await getAdminUserId(), sessionId]
  );
  const taskId = created.rows[0].id;
  await query("INSERT INTO session_task_links (session_id, task_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [sessionId, taskId]);
  await query("INSERT INTO task_events (task_id, event_type, actor, summary, payload) VALUES ($1, $2, $3, $4, $5)", [
    taskId,
    "task.created_from_session",
    "api",
    "Task created from session task endpoint",
    safeBody
  ]);
  const run = safeBody.execute ? await executeAgentRun(taskId) : null;
  reply.code(201);
  return { id: taskId, run };
});

app.get("/tasks/:id", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  const task = await query("SELECT * FROM tasks WHERE id = $1", [id]);
  if (!task.rowCount) return reply.code(404).send({ error: "task not found" });

  const [events, calls, memories, skills, rollbacks, approvals, artifacts] = await Promise.all([
    query("SELECT * FROM task_events WHERE task_id = $1 ORDER BY created_at ASC", [id]),
    query("SELECT * FROM tool_calls WHERE task_id = $1 ORDER BY started_at ASC", [id]),
    query("SELECT * FROM memories WHERE source_task_id = $1 ORDER BY created_at DESC", [id]),
    query("SELECT sv.* FROM skill_versions sv WHERE sv.source_task_id = $1 ORDER BY sv.created_at DESC", [id]),
    query("SELECT * FROM rollback_plans WHERE task_id = $1 ORDER BY created_at DESC", [id]),
    query("SELECT * FROM approvals WHERE task_id = $1 ORDER BY created_at DESC", [id]),
    query("SELECT * FROM artifacts WHERE task_id = $1 ORDER BY created_at DESC", [id])
  ]);

  return {
    task: redactSecrets(task.rows[0]),
    events: redactRows(events.rows),
    toolCalls: redactRows(calls.rows),
    memories: redactRows(memories.rows),
    skillVersions: redactRows(skills.rows),
    rollbackPlans: redactRows(rollbacks.rows),
    approvals: redactRows(approvals.rows),
    artifacts: redactRows(artifacts.rows)
  };
});

app.post("/tasks/:id/execute", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  const exists = await query("SELECT id FROM tasks WHERE id = $1", [id]);
  if (!exists.rowCount) return reply.code(404).send({ error: "task not found" });

  await query("INSERT INTO task_events (task_id, event_type, actor, summary) VALUES ($1, $2, $3, $4)", [
    id,
    "agent.execution_requested",
    "api",
    "Execution requested by control plane"
  ]);
  return executeAgentRun(id);
});

app.post("/tasks/:id/cancel", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  return cancelAgentRun(id);
});

app.post("/tasks/:id/pause", async (request) => {
  return pauseAgentRun((request.params as { id: string }).id);
});

app.post("/tasks/:id/resume", async (request) => {
  return resumeAgentRun((request.params as { id: string }).id);
});

app.post("/tasks/:id/retry", async (request) => {
  return retryAgentRun((request.params as { id: string }).id);
});

app.get("/tasks/:id/replay", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  const task = await query("SELECT id FROM tasks WHERE id = $1", [id]);
  if (!task.rowCount) return reply.code(404).send({ error: "task not found" });
  return getAgentReplay(id).then((body) => redactSecrets(body)).catch(async () => {
    const events = await query("SELECT event_type, actor, summary, payload, created_at FROM task_events WHERE task_id = $1 ORDER BY created_at ASC", [id]);
    return { taskId: id, replay: redactRows(events.rows) };
  });
});

app.get("/tasks/:id/events/stream", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  const options = z.object({ once: z.enum(["true", "false"]).default("false") }).parse(request.query);
  const task = await query("SELECT id FROM tasks WHERE id = $1", [id]);
  if (!task.rowCount) return reply.code(404).send({ error: "task not found" });

  reply.raw.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive"
  });

  let lastCreatedAt = new Date(0).toISOString();
  let closed = false;
  request.raw.on("close", () => {
    closed = true;
  });

  const writeEvents = async () => {
    const events = await query(
      `SELECT id, event_type, actor, summary, payload, created_at
       FROM task_events
       WHERE task_id = $1 AND created_at > $2
       ORDER BY created_at ASC
       LIMIT 100`,
      [id, lastCreatedAt]
    );
    for (const event of events.rows) {
      lastCreatedAt = event.created_at instanceof Date ? event.created_at.toISOString() : String(event.created_at);
      reply.raw.write(`event: ${event.event_type}\n`);
      reply.raw.write(`data: ${JSON.stringify(redactSecrets(event))}\n\n`);
    }
    if (options.once === "true") {
      closed = true;
      reply.raw.end();
    }
  };

  await writeEvents();
  if (options.once === "true") return reply;
  const timer = setInterval(() => {
    if (closed) {
      clearInterval(timer);
      return;
    }
    writeEvents().catch((error) => {
      reply.raw.write(`event: stream.error\ndata: ${JSON.stringify({ error: String(error) })}\n\n`);
    });
  }, 2000);
  return reply;
});

app.get("/memories", async (request) => {
  const filters = z.object({
    q: z.string().optional(),
    sessionId: z.string().uuid().optional(),
    scope: z.string().optional(),
    type: z.string().optional(),
    enabled: z.enum(["true", "false"]).optional()
  }).parse(request.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.q) {
    params.push(`%${filters.q}%`);
    where.push(`(title ILIKE $${params.length} OR content ILIKE $${params.length})`);
  }
  if (filters.sessionId) {
    params.push(filters.sessionId);
    where.push(`source_session_id = $${params.length}`);
  }
  if (filters.scope) {
    params.push(filters.scope);
    where.push(`scope = $${params.length}`);
  }
  if (filters.type) {
    params.push(filters.type);
    where.push(`memory_type = $${params.length}`);
  }
  if (filters.enabled) {
    params.push(filters.enabled === "true");
    where.push(`enabled = $${params.length}`);
  } else if (filters.q) {
    params.push(true);
    where.push(`enabled = $${params.length}`);
  }
  const result = await query(
    `SELECT * FROM memories
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY updated_at DESC NULLS LAST, created_at DESC
     LIMIT 100`,
    params
  );
  return { memories: redactRows(result.rows) };
});

app.post("/memories/:id/disable", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  const result = await query("UPDATE memories SET enabled = false, updated_at = now() WHERE id = $1 RETURNING id", [id]);
  if (!result.rowCount) return reply.code(404).send({ error: "memory not found" });
  return { ok: true };
});

app.get("/skills", async () => {
  const result = await query(
    `SELECT s.*, sv.content, sv.changelog
     FROM skills s
     LEFT JOIN skill_versions sv ON sv.skill_id = s.id AND sv.version = s.active_version
     ORDER BY s.name ASC`
  );
  return { skills: redactRows(result.rows) };
});

app.get("/skills/:id", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  const skill = await query("SELECT * FROM skills WHERE id = $1", [id]);
  if (!skill.rowCount) return reply.code(404).send({ error: "skill not found" });
  const versions = await query(
    `SELECT sv.*,
            lag(sv.id) OVER (PARTITION BY sv.skill_id ORDER BY sv.version) AS previous_version_id,
            (sv.version = s.active_version) AS is_active
     FROM skill_versions sv
     JOIN skills s ON s.id = sv.skill_id
     WHERE sv.skill_id = $1
     ORDER BY sv.version DESC`,
    [id]
  );
  return { skill: redactSecrets(skill.rows[0]), versions: redactRows(versions.rows) };
});

app.get("/skills/:id/versions/:version", async (request, reply) => {
  const { id, version } = request.params as { id: string; version: string };
  const result = await query(
    `WITH versions AS (
       SELECT sv.*,
              lag(sv.id) OVER (PARTITION BY sv.skill_id ORDER BY sv.version) AS previous_version_id
       FROM skill_versions sv
       WHERE sv.skill_id = $1
     )
     SELECT versions.*, (versions.version = s.active_version) AS is_active
     FROM versions
     JOIN skills s ON s.id = versions.skill_id
     WHERE versions.version = $2`,
    [id, Number(version)]
  );
  if (!result.rowCount) return reply.code(404).send({ error: "skill version not found" });
  return { version: redactSecrets(result.rows[0]) };
});

app.get("/skills/:id/versions/:version/diff", async (request, reply) => {
  const { id, version } = request.params as { id: string; version: string };
  const result = await query(
    `WITH versions AS (
       SELECT sv.*,
              lag(sv.content) OVER (PARTITION BY sv.skill_id ORDER BY sv.version) AS previous_content,
              lag(sv.changelog) OVER (PARTITION BY sv.skill_id ORDER BY sv.version) AS previous_changelog,
              lag(sv.id) OVER (PARTITION BY sv.skill_id ORDER BY sv.version) AS previous_version_id
       FROM skill_versions sv
       WHERE sv.skill_id = $1
     )
     SELECT *
     FROM versions
     WHERE version = $2`,
    [id, Number(version)]
  );
  if (!result.rowCount) return reply.code(404).send({ error: "skill version not found" });
  const row = result.rows[0];
  const current = row.content as Record<string, unknown>;
  const previous = (row.previous_content ?? {}) as Record<string, unknown>;
  const currentKeys = new Set(Object.keys(current));
  const previousKeys = new Set(Object.keys(previous));
  const added = [...currentKeys].filter((key) => !previousKeys.has(key));
  const removed = [...previousKeys].filter((key) => !currentKeys.has(key));
  const changed = [...currentKeys].filter((key) => previousKeys.has(key) && JSON.stringify(current[key]) !== JSON.stringify(previous[key]));
  return {
    skillId: id,
    version: Number(version),
    previousVersionId: row.previous_version_id,
    changelog: redactSecrets(row.changelog),
    previousChangelog: redactSecrets(row.previous_changelog),
    diff: { added, removed, changed },
    current: redactSecrets(current),
    previous: redactSecrets(previous)
  };
});

app.post("/skills/:id/rollback", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  const body = skillRollbackSchema.parse(request.body ?? {});
  const current = await query<{ active_version: number }>("SELECT active_version FROM skills WHERE id = $1", [id]);
  if (!current.rowCount) return reply.code(404).send({ error: "skill not found" });
  const nextVersion = body.targetVersion ?? Math.max(1, current.rows[0].active_version - 1);
  const target = await query("SELECT id, version, changelog FROM skill_versions WHERE skill_id = $1 AND version = $2", [id, nextVersion]);
  if (!target.rowCount) return reply.code(404).send({ error: "target skill version not found" });
  await query("UPDATE skills SET active_version = $1, updated_at = now() WHERE id = $2", [nextVersion, id]);
  return {
    ok: true,
    activeVersion: nextVersion,
    previousActiveVersion: current.rows[0].active_version,
    targetVersion: redactSecrets(target.rows[0])
  };
});

app.get("/approvals", async () => {
  const result = await query("SELECT * FROM approvals ORDER BY created_at DESC LIMIT 100");
  return { approvals: redactRows(result.rows) };
});

app.post("/approvals/:id/decide", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  const body = z.object({ status: z.enum(["approved", "rejected"]) }).parse(request.body);
  const adminId = await getAdminUserId();
  const result = await query(
    "UPDATE approvals SET status = $1, decided_by = $2, decided_at = now() WHERE id = $3 RETURNING task_id",
    [body.status, adminId, id]
  );
  if (!result.rowCount) return reply.code(404).send({ error: "approval not found" });
  await query("INSERT INTO task_events (task_id, event_type, actor, summary, payload) VALUES ($1, $2, $3, $4, $5)", [
    result.rows[0].task_id,
    `approval.${body.status}`,
    "api",
    `Approval ${body.status}`,
    { approvalId: id }
  ]);
  if (body.status === "approved") {
    return executeAgentRun(result.rows[0].task_id);
  }
  await query("UPDATE tasks SET status = 'failed', error = 'Approval rejected', updated_at = now() WHERE id = $1", [result.rows[0].task_id]);
  return { ok: true, status: "rejected" };
});

app.get("/rollback-plans", async () => {
  const result = await query("SELECT * FROM rollback_plans ORDER BY created_at DESC LIMIT 100");
  return { rollbackPlans: redactRows(result.rows) };
});

app.post("/rollback-plans/:id/execute", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  return executeAgentRollback(id).then((body) => redactSecrets(body)).catch(async () => {
    const result = await query(
      "UPDATE rollback_plans SET status = 'executed', executed_at = now(), executed_result = $1 WHERE id = $2 RETURNING task_id, strategy",
      [{ mode: "compensation", executedBy: "api" }, id]
    );
    if (!result.rowCount) return reply.code(404).send({ error: "rollback plan not found" });
    await query("INSERT INTO task_events (task_id, event_type, actor, summary, payload) VALUES ($1, $2, $3, $4, $5)", [
      result.rows[0].task_id,
      "rollback.executed",
      "api",
      `Compensating rollback executed with strategy ${result.rows[0].strategy}`,
      { rollbackPlanId: id }
    ]);
    return { ok: true };
  });
});

app.get("/rollback-plans/:id/dry-run", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  return dryRunAgentRollback(id).then((body) => redactSecrets(body)).catch(async () => {
    const result = await query("SELECT * FROM rollback_plans WHERE id = $1", [id]);
    if (!result.rowCount) return reply.code(404).send({ error: "rollback plan not found" });
    return { mode: "dry_run", rollbackPlan: redactSecrets(result.rows[0]), safeToExecute: result.rows[0].status === "planned" };
  });
});

app.get("/audit/events", async (request) => {
  const queryString = new URLSearchParams(request.query as Record<string, string>).toString();
  return redactSecrets(await getAgentAudit(queryString ? `?${queryString}` : ""));
});

app.get("/mcp/tools", async () => {
  return getAgentMcpTools();
});

const port = Number(process.env.API_PORT ?? 3001);
await app.listen({ host: "0.0.0.0", port });
