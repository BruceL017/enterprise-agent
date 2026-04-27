import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3001";

type Task = {
  id: string;
  title: string;
  status: string;
  risk_level: string;
  environment: string;
  permission_mode: string;
  created_at: string;
};

type TaskDetail = {
  task: Record<string, unknown>;
  events: Array<Record<string, unknown>>;
  toolCalls: Array<Record<string, unknown>>;
  memories: Array<Record<string, unknown>>;
  skillVersions: Array<Record<string, unknown>>;
  rollbackPlans: Array<Record<string, unknown>>;
  approvals: Array<Record<string, unknown>>;
  artifacts: Array<Record<string, unknown>>;
};

type SessionDetail = {
  session: Record<string, unknown>;
  messages: Array<Record<string, unknown>>;
  tasks: Array<Record<string, unknown>>;
  memories: Array<Record<string, unknown>>;
};

type SkillDetail = {
  skill: Record<string, unknown>;
  versions: Array<Record<string, unknown>>;
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const token = window.localStorage.getItem("agent_api_token") ?? "";
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {})
    }
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

function App() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [overview, setOverview] = useState<Record<string, Array<Record<string, unknown>>>>({});
  const [title, setTitle] = useState("回忆上周测试 bug，读取最新 SOP，修复并生成 HTML 演示");
  const [description, setDescription] = useState("Use enterprise memory, skills, tools, rollback, and self-evolution loop.");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [operationResult, setOperationResult] = useState<Record<string, unknown> | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [sessionDetail, setSessionDetail] = useState<SessionDetail | null>(null);
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const [skillDetail, setSkillDetail] = useState<SkillDetail | null>(null);
  const [replay, setReplay] = useState<Record<string, unknown> | null>(null);
  const [authToken, setAuthToken] = useState(() => window.localStorage.getItem("agent_api_token") ?? "");
  const [auth, setAuth] = useState<Record<string, unknown> | null>(null);

  async function loadTasks() {
    const data = await api<{ tasks: Task[] }>("/tasks");
    setTasks(data.tasks);
    if (!selectedTaskId && data.tasks[0]) setSelectedTaskId(data.tasks[0].id);
  }

  async function loadDetail(taskId: string) {
    const data = await api<TaskDetail>(`/tasks/${taskId}`);
    setDetail(data);
    const replayData = await api<Record<string, unknown>>(`/tasks/${taskId}/replay`);
    setReplay(replayData);
  }

  async function loadOverview() {
    const [providers, providerHealth, providerConfigs, tools, memories, skills, approvals, rollbackPlans, mcp] = await Promise.all([
      api<{ providers: Array<Record<string, unknown>> }>("/providers"),
      api<{ providers: Array<Record<string, unknown>> }>("/providers/health").catch(() => ({ providers: [] })),
      api<{ configs: Array<Record<string, unknown>> }>("/providers/configs").catch(() => ({ configs: [] })),
      api<{ tools: Array<Record<string, unknown>> }>("/tools"),
      api<{ memories: Array<Record<string, unknown>> }>("/memories"),
      api<{ skills: Array<Record<string, unknown>> }>("/skills"),
      api<{ approvals: Array<Record<string, unknown>> }>("/approvals"),
      api<{ rollbackPlans: Array<Record<string, unknown>> }>("/rollback-plans"),
      api<{ servers: Array<Record<string, unknown>> }>("/mcp/tools").catch(() => ({ servers: [] }))
    ]);
    const sessions = await api<{ sessions: Array<Record<string, unknown>> }>("/sessions").catch(() => ({ sessions: [] }));
    setOverview({
      sessions: sessions.sessions,
      providers: providers.providers,
      providerHealth: providerHealth.providers,
      providerConfigs: providerConfigs.configs,
      tools: tools.tools,
      memories: memories.memories,
      skills: skills.skills,
      approvals: approvals.approvals,
      rollbackPlans: rollbackPlans.rollbackPlans,
      mcp: mcp.servers
    });
    if (!selectedSessionId && sessions.sessions[0]) setSelectedSessionId(String(sessions.sessions[0].id));
    if (!selectedSkillId && skills.skills[0]) setSelectedSkillId(String(skills.skills[0].id));
  }

  async function loadAuth() {
    setAuth(await api<Record<string, unknown>>("/auth/me"));
  }

  useEffect(() => {
    Promise.all([loadAuth(), loadTasks(), loadOverview()]).catch((err) => setError(String(err)));
  }, []);

  useEffect(() => {
    if (!selectedTaskId) return;
    loadDetail(selectedTaskId).catch((err) => setError(String(err)));
    const timer = window.setInterval(() => loadDetail(selectedTaskId).catch(() => undefined), 3000);
    return () => window.clearInterval(timer);
  }, [selectedTaskId]);

  useEffect(() => {
    if (!selectedSessionId) return;
    api<SessionDetail>(`/sessions/${selectedSessionId}`).then(setSessionDetail).catch((err) => setError(String(err)));
  }, [selectedSessionId]);

  useEffect(() => {
    if (!selectedSkillId) return;
    api<SkillDetail>(`/skills/${selectedSkillId}`).then(setSkillDetail).catch((err) => setError(String(err)));
  }, [selectedSkillId]);

  const stats = useMemo(() => {
    const total = tasks.length;
    const running = tasks.filter((task) => task.status === "running").length;
    const completed = tasks.filter((task) => task.status === "completed").length;
    const pendingApprovals = detail?.approvals.filter((approval) => approval.status === "pending").length ?? 0;
    return { total, running, completed, pendingApprovals };
  }, [tasks, detail]);

  async function createAndRun() {
    setBusy(true);
    setError(null);
    try {
      const created = await api<{ id: string }>("/tasks", {
        method: "POST",
        body: JSON.stringify({
          title,
          description,
          environment: "test",
          riskLevel: "low",
          permissionMode: "workspace_write"
        })
      });
      setSelectedTaskId(created.id);
      await api(`/tasks/${created.id}/execute`, { method: "POST" });
      await loadTasks();
      await loadOverview();
      await loadDetail(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function executeSelected() {
    if (!selectedTaskId) return;
    setBusy(true);
    try {
      await api(`/tasks/${selectedTaskId}/execute`, { method: "POST" });
      await loadTasks();
      await loadOverview();
      await loadDetail(selectedTaskId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function approve(id: unknown, status: "approved" | "rejected") {
    await api(`/approvals/${id}/decide`, { method: "POST", body: JSON.stringify({ status }) });
    await loadOverview();
    if (selectedTaskId) await loadDetail(selectedTaskId);
  }

  async function rollback(id: unknown) {
    setOperationResult(await api<Record<string, unknown>>(`/rollback-plans/${id}/execute`, { method: "POST" }));
    await loadOverview();
    if (selectedTaskId) await loadDetail(selectedTaskId);
  }

  async function dryRunRollback(id: unknown) {
    setOperationResult(await api<Record<string, unknown>>(`/rollback-plans/${id}/dry-run`));
    if (selectedTaskId) await loadDetail(selectedTaskId);
  }

  async function rollbackSkill(id: unknown, version: unknown) {
    setOperationResult(await api<Record<string, unknown>>(`/skills/${id}/rollback`, {
      method: "POST",
      body: JSON.stringify({ targetVersion: Number(version) })
    }));
    await loadOverview();
    setSkillDetail(await api<SkillDetail>(`/skills/${id}`));
  }

  async function control(action: "pause" | "resume" | "retry" | "cancel") {
    if (!selectedTaskId) return;
    setBusy(true);
    try {
      await api(`/tasks/${selectedTaskId}/${action}`, { method: "POST" });
      await loadTasks();
      await loadDetail(selectedTaskId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveAuthToken() {
    if (authToken) window.localStorage.setItem("agent_api_token", authToken);
    else window.localStorage.removeItem("agent_api_token");
    await loadAuth();
    await Promise.all([loadTasks(), loadOverview()]);
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Enterprise Agent v0.1</p>
          <h1>Control Plane</h1>
        </div>
        <div className="authbar">
          <span className="status">API {API_BASE} · role {String(auth?.role ?? "unknown")}</span>
          <input
            value={authToken}
            onChange={(event) => setAuthToken(event.target.value)}
            placeholder="API token"
            aria-label="API token"
            type="password"
          />
          <button className="secondary" onClick={saveAuthToken}>Login</button>
        </div>
      </header>

      <section className="metrics">
        <Metric label="Tasks" value={stats.total} />
        <Metric label="Running" value={stats.running} />
        <Metric label="Completed" value={stats.completed} />
        <Metric label="Approvals" value={stats.pendingApprovals} />
      </section>

      <section className="composer">
        <input value={title} onChange={(event) => setTitle(event.target.value)} aria-label="Task title" />
        <textarea value={description} onChange={(event) => setDescription(event.target.value)} aria-label="Task description" />
        <div className="actions">
          <button onClick={createAndRun} disabled={busy}>{busy ? "Running" : "Create + Run"}</button>
          <button className="secondary" onClick={executeSelected} disabled={!selectedTaskId || busy}>Run Selected</button>
          <button className="secondary" onClick={() => control("pause")} disabled={!selectedTaskId || busy}>Pause</button>
          <button className="secondary" onClick={() => control("resume")} disabled={!selectedTaskId || busy}>Resume</button>
          <button className="secondary" onClick={() => control("retry")} disabled={!selectedTaskId || busy}>Retry</button>
          <button className="secondary" onClick={() => control("cancel")} disabled={!selectedTaskId || busy}>Cancel</button>
        </div>
      </section>

      {error && <pre className="error">{error}</pre>}
      {operationResult && (
        <details className="raw" open>
          <summary>Last operation result</summary>
          <pre>{JSON.stringify(operationResult, null, 2)}</pre>
        </details>
      )}

      <section className="layout">
        <aside className="tasklist">
          <h2>Tasks</h2>
          {tasks.map((task) => (
            <button
              key={task.id}
              className={task.id === selectedTaskId ? "task active" : "task"}
              onClick={() => setSelectedTaskId(task.id)}
            >
              <span>{task.title}</span>
              <small>{task.status} · {task.environment} · {task.risk_level}</small>
            </button>
          ))}
        </aside>

        <section className="detail">
          <h2>Execution Trace</h2>
          {detail ? (
            <>
              <div className="panels">
                <Panel title="Events" items={detail.events} labelKey="event_type" />
                <Panel title="Tool Calls" items={detail.toolCalls} labelKey="tool_name" />
                <Panel title="Memory Updates" items={detail.memories} labelKey="title" />
                <Panel title="Skill Versions" items={detail.skillVersions} labelKey="changelog" />
              </div>

              {replay && (
                <div className="ops">
                  <h3>Replay Integrity</h3>
                  <div className="timelineStatus">
                    <strong>{readPath(replay, ["integrity", "ok"]) ? "Complete" : "Needs Review"}</strong>
                    <small>{String(readPath(replay, ["event_count"]) ?? 0)} events · missing {JSON.stringify(readPath(replay, ["integrity", "missing_core_events"]) ?? [])}</small>
                  </div>
                  <div className="timeline">
                    {asRecords(replay.timeline).map((event, index) => (
                      <div className="timelineItem" key={`${String(event.event_type)}-${index}`}>
                        <strong>{String(event.event_type)}</strong>
                        <small>{String(event.summary ?? event.actor ?? "")}</small>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="ops">
                <h3>Approvals</h3>
                {detail.approvals.length === 0 && <p>No approval gates for this task.</p>}
                {detail.approvals.map((approval) => (
                  <div className="oprow" key={String(approval.id)}>
                    <span>{String(approval.status)} · {String(approval.reason)}</span>
                    {approval.status === "pending" && (
                      <div>
                        <button onClick={() => approve(approval.id, "approved")}>Approve</button>
                        <button className="secondary" onClick={() => approve(approval.id, "rejected")}>Reject</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="ops">
                <h3>Rollback Plans</h3>
                {detail.rollbackPlans.map((plan) => (
                  <div className="oprow" key={String(plan.id)}>
                    <span>{String(plan.strategy)} · {String(plan.status)}</span>
                    <div>
                      <button className="secondary" onClick={() => dryRunRollback(plan.id)}>Dry Run</button>
                      {plan.status === "planned" && <button onClick={() => rollback(plan.id)}>Execute Rollback</button>}
                    </div>
                  </div>
                ))}
              </div>

              <details className="raw">
                <summary>Raw replay payload</summary>
                <pre>{JSON.stringify(detail, null, 2)}</pre>
              </details>
            </>
          ) : (
            <p>Select a task to inspect events, tools, memory, skills, approvals, and rollback.</p>
          )}
        </section>
      </section>

      <section className="controlGrid">
        <SelectablePanel title="Sessions" items={overview.sessions ?? []} labelKey="title" selectedId={selectedSessionId} onSelect={setSelectedSessionId} />
        <OverviewPanel title="Providers" items={overview.providers ?? []} labelKey="provider" />
        <OverviewPanel title="Provider Health" items={overview.providerHealth ?? []} labelKey="provider" />
        <OverviewPanel title="Provider Configs" items={overview.providerConfigs ?? []} labelKey="provider" />
        <OverviewPanel title="Tool Registry" items={overview.tools ?? []} labelKey="name" />
        <OverviewPanel title="Memories" items={overview.memories ?? []} labelKey="title" />
        <SelectablePanel title="Skills / SOP" items={overview.skills ?? []} labelKey="name" selectedId={selectedSkillId} onSelect={setSelectedSkillId} />
        <OverviewPanel title="Approvals" items={overview.approvals ?? []} labelKey="status" />
        <OverviewPanel title="Rollback Plans" items={overview.rollbackPlans ?? []} labelKey="strategy" />
        <OverviewPanel title="MCP Gateway" items={overview.mcp ?? []} labelKey="name" />
      </section>

      <section className="governanceGrid">
        <section className="panel">
          <h3>Session Detail</h3>
          {sessionDetail ? (
            <>
              <div className="row">
                <strong>{String(sessionDetail.session.title)}</strong>
                <small>{sessionDetail.messages.length} messages · {sessionDetail.tasks.length} tasks · {sessionDetail.memories.length} memories</small>
              </div>
              <SubPanel title="Messages" items={sessionDetail.messages} labelKey="role" />
              <SubPanel title="Linked Tasks" items={sessionDetail.tasks} labelKey="title" />
              <SubPanel title="Memories" items={sessionDetail.memories} labelKey="title" />
            </>
          ) : (
            <p>No session selected.</p>
          )}
        </section>

        <section className="panel">
          <h3>Skill Versions</h3>
          {skillDetail ? (
            <>
              <div className="row">
                <strong>{String(skillDetail.skill.name)}</strong>
                <small>active v{String(skillDetail.skill.active_version)} · {skillDetail.versions.length} versions</small>
              </div>
              {skillDetail.versions.map((version) => (
                <div className="oprow" key={String(version.id)}>
                  <span>v{String(version.version)} · {String(version.changelog ?? "No changelog")}</span>
                  {!version.is_active && <button className="secondary" onClick={() => rollbackSkill(skillDetail.skill.id, version.version)}>Rollback</button>}
                </div>
              ))}
            </>
          ) : (
            <p>No skill selected.</p>
          )}
        </section>
      </section>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function Panel({ title, items, labelKey }: { title: string; items: Array<Record<string, unknown>>; labelKey: string }) {
  return (
    <section className="panel">
      <h3>{title}</h3>
      {items.slice(-8).map((item) => (
        <div className="row" key={String(item.id ?? item.created_at)}>
          <strong>{String(item[labelKey] ?? "item")}</strong>
          <small>{String(item.summary ?? item.status ?? item.created_at ?? "")}</small>
        </div>
      ))}
      {items.length === 0 && <p>No records yet.</p>}
    </section>
  );
}

function OverviewPanel({ title, items, labelKey }: { title: string; items: Array<Record<string, unknown>>; labelKey: string }) {
  return (
    <section className="panel">
      <h3>{title}</h3>
      {items.slice(0, 10).map((item, index) => (
        <div className="row" key={String(item.id ?? item[labelKey] ?? index)}>
          <strong>{String(item[labelKey] ?? "item")}</strong>
          <small>{String(item.status ?? item.riskLevel ?? item.risk_level ?? item.description ?? item.default_model ?? "")}</small>
        </div>
      ))}
      {items.length === 0 && <p>No records yet.</p>}
    </section>
  );
}

function SelectablePanel({
  title,
  items,
  labelKey,
  selectedId,
  onSelect
}: {
  title: string;
  items: Array<Record<string, unknown>>;
  labelKey: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <section className="panel">
      <h3>{title}</h3>
      {items.slice(0, 10).map((item, index) => (
        <button
          className={String(item.id) === selectedId ? "selectRow active" : "selectRow"}
          key={String(item.id ?? item[labelKey] ?? index)}
          onClick={() => onSelect(String(item.id))}
        >
          <strong>{String(item[labelKey] ?? "item")}</strong>
          <small>{String(item.status ?? item.task_count ?? item.description ?? "")}</small>
        </button>
      ))}
      {items.length === 0 && <p>No records yet.</p>}
    </section>
  );
}

function SubPanel({ title, items, labelKey }: { title: string; items: Array<Record<string, unknown>>; labelKey: string }) {
  return (
    <div className="subpanel">
      <h4>{title}</h4>
      {items.slice(0, 5).map((item, index) => (
        <div className="row compact" key={String(item.id ?? index)}>
          <strong>{String(item[labelKey] ?? "item")}</strong>
          <small>{String(item.content ?? item.status ?? item.memory_type ?? item.created_at ?? "")}</small>
        </div>
      ))}
      {items.length === 0 && <p>No records yet.</p>}
    </div>
  );
}

function asRecords(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => item !== null && typeof item === "object") : [];
}

function readPath(value: unknown, path: string[]): unknown {
  let current = value;
  for (const segment of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

createRoot(document.getElementById("root")!).render(<App />);
