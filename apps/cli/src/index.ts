#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { Command } from "commander";
import { ApiClient, print } from "./client.js";

const program = new Command();
const api = new ApiClient();

program
  .name("agent")
  .description("Enterprise Agent CLI. Uses API Server only; never connects directly to DB or Runtime.")
  .version("0.1.0");

program
  .command("health")
  .description("Check API and runtime health")
  .action(async () => print(await api.get("/health")));

const ops = program.command("ops").description("Operational health, migration, and metrics checks");
ops.command("health").action(async () => print(await api.get("/ops/health")));
ops.command("metrics").action(async () => print(await api.get("/ops/metrics")));
ops.command("migrations").action(async () => print(await api.get("/ops/migrations")));

const sessions = program.command("session").description("Manage sessions");

sessions.command("list").action(async () => print(await api.get("/sessions")));

sessions
  .command("create")
  .argument("[title]", "session title", "CLI session")
  .option("--scope <scope>", "memory scope", "global")
  .action(async (title, options) => print(await api.post("/sessions", { title, scope: options.scope })));

sessions.command("show").argument("<session_id>").action(async (sessionId) => print(await api.get(`/sessions/${sessionId}`)));

const task = program.command("task").description("Manage executable tasks");

task.command("list").action(async () => print(await api.get("/tasks")));

task
  .command("create")
  .argument("<title>")
  .option("-d, --description <description>", "task description", "")
  .option("--session <session_id>", "attach task to session")
  .option("--env <environment>", "test or production", "test")
  .option("--risk <risk_level>", "low, medium, high, critical", "low")
  .option("--permission <mode>", "read_only, workspace_write, approval_required, admin_full_access", "workspace_write")
  .action(async (title, options) => {
    print(await api.post("/tasks", {
      title,
      description: options.description,
      sessionId: options.session,
      environment: options.env,
      riskLevel: options.risk,
      permissionMode: options.permission
    }));
  });

task.command("run").argument("<task_id>").action(async (taskId) => print(await api.post(`/tasks/${taskId}/execute`)));
task.command("status").argument("<task_id>").action(async (taskId) => print(await api.get(`/tasks/${taskId}`)));
task.command("events").argument("<task_id>").action(async (taskId) => print(await api.get(`/tasks/${taskId}/replay`)));
task.command("replay").argument("<task_id>").action(async (taskId) => print(await api.get(`/tasks/${taskId}/replay`)));
task.command("retry").argument("<task_id>").action(async (taskId) => print(await api.post(`/tasks/${taskId}/retry`)));
task.command("cancel").argument("<task_id>").action(async (taskId) => print(await api.post(`/tasks/${taskId}/cancel`)));
task.command("pause").argument("<task_id>").action(async (taskId) => print(await api.post(`/tasks/${taskId}/pause`)));
task.command("resume").argument("<task_id>").action(async (taskId) => print(await api.post(`/tasks/${taskId}/resume`)));

const memory = program.command("memory").description("Search and manage memories");
memory
  .command("list")
  .option("--session <session_id>", "filter by source session")
  .option("--scope <scope>", "filter by memory scope")
  .option("--type <type>", "filter by memory type")
  .option("--disabled", "show disabled memories")
  .action(async (options) => {
    const params = new URLSearchParams();
    if (options.session) params.set("sessionId", options.session);
    if (options.scope) params.set("scope", options.scope);
    if (options.type) params.set("type", options.type);
    if (options.disabled) params.set("enabled", "false");
    const query = params.toString();
    print(await api.get(`/memories${query ? `?${query}` : ""}`));
  });
memory
  .command("search")
  .argument("<query>")
  .option("--session <session_id>", "filter by source session")
  .option("--scope <scope>", "filter by memory scope")
  .option("--type <type>", "filter by memory type")
  .action(async (queryText, options) => {
    const params = new URLSearchParams({ q: queryText });
    if (options.session) params.set("sessionId", options.session);
    if (options.scope) params.set("scope", options.scope);
    if (options.type) params.set("type", options.type);
    print(await api.get(`/memories?${params}`));
  });
memory.command("disable").argument("<memory_id>").action(async (memoryId) => print(await api.post(`/memories/${memoryId}/disable`)));

const skill = program.command("skill").description("Manage skills and SOP versions");
skill.command("list").action(async () => print(await api.get("/skills")));
skill.command("show").argument("<skill_id>").action(async (skillId) => print(await api.get(`/skills/${skillId}`)));
skill.command("version").argument("<skill_id>").argument("<version>").action(async (skillId, version) => print(await api.get(`/skills/${skillId}/versions/${version}`)));
skill.command("diff").argument("<skill_id>").argument("<version>").action(async (skillId, version) => print(await api.get(`/skills/${skillId}/versions/${version}/diff`)));
skill
  .command("rollback")
  .argument("<skill_id>")
  .option("--to <version>", "target version")
  .action(async (skillId, options) => {
    const body = options.to ? { targetVersion: Number(options.to) } : undefined;
    print(await api.post(`/skills/${skillId}/rollback`, body));
  });

const approvals = program.command("approvals").description("Manage approval gates");
approvals.command("list").action(async () => print(await api.get("/approvals")));
approvals.command("approve").argument("<approval_id>").action(async (approvalId) => print(await api.post(`/approvals/${approvalId}/decide`, { status: "approved" })));
approvals.command("reject").argument("<approval_id>").action(async (approvalId) => print(await api.post(`/approvals/${approvalId}/decide`, { status: "rejected" })));

const rollback = program.command("rollback").description("Inspect and execute compensating rollback");
rollback.command("list").action(async () => print(await api.get("/rollback-plans")));
rollback.command("dry-run").argument("<rollback_plan_id>").action(async (id) => print(await api.get(`/rollback-plans/${id}/dry-run`)));
rollback.command("execute").argument("<rollback_plan_id>").action(async (id) => print(await api.post(`/rollback-plans/${id}/execute`)));

const providersCommand = program.command("providers").description("Inspect and configure model providers");
providersCommand.action(async () => print(await api.get("/providers")));
providersCommand.command("list").action(async () => print(await api.get("/providers")));
providersCommand.command("health").action(async () => print(await api.get("/providers/health")));
providersCommand.command("stats").action(async () => print(await api.get("/providers/stats")));
providersCommand.command("configs").action(async () => print(await api.get("/providers/configs")));
providersCommand
  .command("config")
  .argument("<provider>")
  .option("--model <model>", "provider model")
  .option("--api-key <api_key>", "API key to encrypt and store")
  .option("--disabled", "disable provider")
  .action(async (provider, options) => {
    print(await api.post(`/providers/${provider}/config`, {
      enabled: !options.disabled,
      model: options.model,
      apiKey: options.apiKey
    }));
  });
program.command("provider-health").description("Show provider health summary").action(async () => print(await api.get("/providers/health")));
program.command("tools").action(async () => print(await api.get("/tools")));
program.command("tool-debug").argument("<tool_call_id>").action(async (toolCallId) => print(await api.get(`/tool-calls/${toolCallId}/debug`)));
program.command("mcp").description("List mock MCP tools").action(async () => print(await api.get("/mcp/tools")));
program
  .command("audit")
  .description("Show audit events")
  .option("--task <task_id>", "filter by task id")
  .option("--tool <tool_name>", "filter by tool name")
  .option("--risk <risk_level>", "filter by risk level")
  .option("--env <environment>", "filter by environment")
  .option("--status <status>", "filter by task status")
  .option("--event <event_type>", "filter by event type")
  .option("--format <format>", "json or csv", "json")
  .action(async (options) => {
    const params = new URLSearchParams();
    if (options.task) params.set("task_id", options.task);
    if (options.tool) params.set("tool", options.tool);
    if (options.risk) params.set("risk_level", options.risk);
    if (options.env) params.set("environment", options.env);
    if (options.status) params.set("status", options.status);
    if (options.event) params.set("event_type", options.event);
    if (options.format) params.set("format", options.format);
    const query = params.toString();
    print(await api.get(`/audit/events${query ? `?${query}` : ""}`));
  });

program
  .command("chat")
  .description("Start an interactive CLI session. Each user message creates and executes a task.")
  .option("--session <session_id>", "existing session id")
  .option("--title <title>", "new session title", "CLI chat session")
  .action(async (options) => {
    let sessionId = options.session as string | undefined;
    if (!sessionId) {
      const created = await api.post<{ id: string }>("/sessions", { title: options.title, scope: "global" });
      sessionId = created.id;
      console.log(`session ${sessionId}`);
    }

    const rl = createInterface({ input, output });
    console.log("Type a task and press Enter. Use /exit to quit.");
    while (true) {
      const line = (await rl.question("agent> ")).trim();
      if (!line) continue;
      if (line === "/exit" || line === "/quit") break;
      const response = await api.post(`/sessions/${sessionId}/messages`, {
        role: "user",
        content: line,
        createTask: true,
        execute: true
      });
      print(response);
    }
    rl.close();
  });

program.parseAsync().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
