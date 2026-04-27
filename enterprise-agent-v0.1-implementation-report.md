# Enterprise Agent v0.2 Progress Report

## Implemented

- Monorepo with npm workspaces.
- Docker Compose stack: PostgreSQL + pgvector, API Server, Agent Runtime, Web Console.
- PostgreSQL migration with enterprise agent tables.
- Fastify API Server for tasks, execution, providers, tools, memories, skills, approvals, rollback plans, and replay.
- Python Agent Runtime with state machine:
  - context retrieval
  - skill loading
  - Claude-style tool-use plan
  - subagent execution
  - tool calls
  - rollback plan creation
  - memory update
  - skill/SOP self-iteration
  - evaluation
  - task completion
- Web Console for operational control.
- Smoke test for the full vertical slice.
- Modular runtime services:
  - `task_executor.py`
  - `task_store.py`
  - `state.py`
  - `replay_service.py`
  - `rollback_service.py`
  - `mcp_gateway.py`
- Expanded mock integration registry:
  - GitHub/GitLab issue, branch, commit, PR, merge, revert
  - Supabase read SQL, test SQL, production approval SQL, reverse SQL
  - Lark doc, task, message
  - Telegram send and compensation
  - MCP register, list tools, call tool
- Web Console management panels for providers, tool registry, memories, skills, approvals, rollback plans, and MCP gateway.
- Unit tests for runtime state transitions, provider fallback, tool policy, and MCP mock gateway.
- Session/conversation model:
  - `sessions`
  - `session_messages`
  - `session_task_links`
- Terminal CLI:
  - session management
  - interactive chat
  - task create/run/status/replay/retry/cancel
  - memory search/list
  - skill list/rollback
  - approvals approve/reject
  - rollback dry-run/execute
  - providers/tools/MCP/audit
- Enhanced smoke test now validates session message -> linked task -> execution.
- Docker Compose now maps PostgreSQL to host port `55432` to avoid conflicts with local PostgreSQL.
- Approval resume has been live-checked:
  - high-risk production task enters `waiting_approval`
  - approval decision resumes persisted plan
  - runtime continues to the next pending tool rather than restarting the task
- Replay/Audit/Rollback hardening:
  - runtime emits `memory.used`, `skill.used`, `approval.requested`, `approval.resumed`, `rollback.plan_created`, `rollback.dry_run`, and `rollback.executed`
  - rollback dry-run is now an append-only audit event, not just a preview response
  - audit can filter by task, tool, risk, environment, task status, and event type
  - audit supports JSON and CSV responses
- Tool Registry contract hardening:
  - runtime validates tool input and output payloads against manifest schemas
  - schema failures create failed `tool_calls` and `tool.validation_failed` events
  - API tool registry exposes matching schema contracts for operator inspection
- Web/CLI operability:
  - Web Console rollback plans now support dry-run before execute
  - CLI `audit` supports filters and CSV export
- Runtime stability and governance pass:
  - multi-approval resume is covered by an automated runtime test
  - eval metrics count persisted approval gates instead of hardcoding zero
  - memory retrieval/update tests cover session scope and all four memory types
  - Memory API and CLI support session/scope/type filters
  - Skill API and CLI expose version detail, previous version linkage, and rollback to an explicit target version
  - smoke test now verifies replay-critical events, rollback dry-run audit visibility, skill version detail, and session-scoped memory query
- 75/100 hardening pass:
  - Memory retrieval now has a pgvector query path and deterministic 1536-dimensional embedding fallback
  - generated memories store pgvector-compatible embeddings plus fallback provider metadata
  - Replay API reports integrity status and missing core timeline events
  - Web Console displays Replay Integrity, Session Detail, and Skill Version governance views
  - Provider Router has a gated OpenAI-compatible adapter path with deterministic fallback preserved for keyless test runs
  - root scripts now include `npm run test`, `test:python`, `test:api`, `test:cli`, and `build`
  - API contract and CLI smoke scripts prove the control plane is usable through API Server only
- 85/100 quasi-production pass:
  - API Server supports optional bearer-token enforcement through `ADMIN_API_TOKEN`
  - CLI supports `AGENT_API_TOKEN` and continues to use API Server only
  - Provider configs support encrypted API-key storage with AES-256-GCM and masked API/CLI output
  - Provider Health combines runtime adapter status with control-plane stored config status
  - Web Console shows Provider Health and Provider Configs panels
  - task events are available through `/tasks/:id/events/stream` as Server-Sent Events
  - API contract verifies provider secret masking, SSE event streaming, replay integrity, session memory, skill detail, rollback dry-run, and audit export
  - CLI smoke verifies provider config/health, skill detail, memory filters, and audit CSV
- 88/100 hardening pass:
  - Provider Router now supports OpenAI-compatible Chat Completions, including custom base URLs
  - real-provider planning records provider telemetry: timeout, retry attempts, rate limit, response id, token usage, and estimated cost
  - provider timeout, HTTP, transport, rate-limit, and no-tool-call paths fall back to deterministic planning with typed telemetry unless fallback is disabled
  - a real provider smoke script verifies API-created task -> real LLM planning -> tool call -> task completion -> replay integrity
  - Runtime task events are written through a redaction layer so API keys, tokens, passwords, authorization headers, and secrets do not persist in event payloads
  - Runtime emits structured JSON logs with task_id, session_id, tool_call_id, trace_id, and error category when available
  - high-risk or production tools without a rollback strategy are blocked by policy before approval/execution
  - API and Runtime expose operational health/metrics endpoints: `/ops/health`, `/ops/migrations`, `/ops/metrics`, and `/metrics`
  - Docker Compose now propagates provider env vars into Runtime and adds healthchecks for Runtime, API, Web, and PostgreSQL
  - CLI exposes `ops health`, `ops metrics`, and `ops migrations`
- 93/100 final landing pass:
  - API Server now has minimal single-tenant RBAC: `admin`, `operator`, and `viewer`
  - Web Console has a token login bar that stores the API token locally and sends it through API Server only
  - admin-only endpoints now cover provider secret configuration, approval decisions, rollback execution, Skill rollback, and memory disable
  - `/providers/stats` summarizes provider usage, fallback count, token count, estimated cost, and last seen time from append-only task events
  - `/tool-calls/:id/debug` returns manifest, input/output, duration, policy decision, approval status, rollback plans, and linked events
  - `/skills/:id/versions/:version/diff` exposes Skill/SOP version diffs for governance review
  - MCP mock gateway defaults newly registered servers to untrusted and requires explicit `trusted` plus `allowed_tools`
  - workflow acceptance script verifies 5 Spec benchmark workflows end to end through API/Runtime/Event/Audit/Rollback
  - memory auto-updates now include eval-gate metadata to support later pollution controls
  - Skill/SOP self-evolution conflict updates now refresh `source_task_id`, preserving provenance after Skill rollback and re-iteration
- 96/100 operational hardening pass:
  - Skill/SOP self-evolution version allocation now runs inside a PostgreSQL transaction with an advisory lock, closing the concurrent workflow/smoke race found during validation
  - Runtime and API expose Prometheus text metrics through `/metrics/prometheus` and `/ops/metrics/prometheus`
  - `github.get_repo_status` provides a real read-only GitHub adapter boundary with mock fallback when credentials or public API quota are unavailable
  - Docker Compose no longer explicitly expands general `GITHUB_TOKEN` in rendered config; read-only GitHub validation uses `GITHUB_READONLY_REPO` and `GITHUB_READONLY_TOKEN`
  - backup and restore scripts were added through `npm run ops:backup` and `npm run ops:restore -- <backup.sql>`
  - backup execution was verified against the running Docker Compose PostgreSQL service
- 98/100 Release Candidate confidence pass:
  - package version set to `0.1.0-rc.1`
  - secret-like values are redacted by key and string pattern across Runtime logs/events, persisted tool calls, rollback plans, approval payloads, task result payloads, API-created events, and API responses exposed to Web/CLI
  - provider token values are no longer explicitly expanded in Docker Compose runtime environment; `.env`/`env_file` is the provider secret path
  - production/high-risk policy now distinguishes no-side-effect read/analyze tools from side-effect tools, preserving approval gates without blocking safe context gathering
  - deterministic planner now covers Supabase test SQL auto-execution and production SQL approval flows used by UAT
  - workflow acceptance now covers Supabase test SQL, production SQL approval/resume, and MCP safe-call audit/replay in addition to the original Spec workflows
  - `npm run release:check` validates secret redaction, three concurrent tasks, production SQL approval, Runtime restart recovery, approval resume from persisted `plan_state`, rollback-plan presence, and metrics
  - backup dumps now use `pg_dump --clean --if-exists`; restore has `--check`, explicit destructive confirmation, and EPIPE-safe process handling
  - isolated Compose restore drill completed successfully and validated restored `task_events` plus `skill_versions`
  - release handoff docs were added: `RELEASE_NOTES.md`, `CHANGELOG.md`, `RUNBOOK.md`, `DEPLOYMENT.md`, `BACKUP_RESTORE.md`, `SECURITY_REVIEW.md`, and `UAT_REPORT.md`
- GitHub upload freeze pass:
  - generated HTML artifacts now redact secret-like input and escape user/model-provided title text
  - API replay, audit, rollback dry-run, and rollback execute proxy responses are redacted before Web/CLI exposure
  - `AUTH_TOKEN_EXPIRES_AT` adds an expiry boundary for single-tenant trial bearer tokens
  - `.gitignore` now covers local env variants, logs, temp files, private keys, local DB files, SQL dumps, generated artifacts, backup dumps, build output, and caches while keeping migration SQL
  - `KNOWN_ISSUES.md` and `PRE_RELEASE_CHECKLIST.md` were added for GitHub release handoff

## Run

```bash
cp .env.example .env
docker compose up --build
npm run smoke
npm run release:check
```

Local non-Docker checks:

```bash
npm run typecheck --workspace @enterprise-agent/api
npm run typecheck --workspace @enterprise-agent/web
npm run build --workspace @enterprise-agent/api
npm run build --workspace @enterprise-agent/web
PYTHONPATH=services/agent .venv/bin/pytest services/agent/tests -q
```

## Verification Run

- `docker compose config`: passed
- `docker compose build --dry-run`: passed
- `docker compose up -d --build`: passed
- `npm run smoke`: passed
- `npm run acceptance:workflows`: passed
- `npm run release:check`: passed
- `npm run smoke:real-provider`: skipped in this RC run because no provider key was present in the process environment; the OpenAI-compatible path remains available and was previously verified with compatible-provider telemetry, tool execution, task completion, and replay integrity
- real GitHub read-only adapter: passed against `openai/openai-python`, mode `real_read_only`
- `curl http://localhost:3001/ops/metrics/prometheus`: passed
- `npm run ops:backup -- backups/rc-verification.sql`: passed
- `npm run ops:restore -- --check backups/rc-verification.sql`: passed
- isolated restore drill into `COMPOSE_PROJECT_NAME=enterprise-agent-restore-drill`: passed
- `npm audit --audit-level=high --omit=dev`: passed, 0 vulnerabilities
- `npm run test`: passed
- `npm run test:api`: passed
- `npm run test:cli`: passed
- `npm run test:python`: passed
- `npm run typecheck --workspace @enterprise-agent/api`: passed
- `npm run typecheck --workspace @enterprise-agent/web`: passed
- `npm run typecheck --workspace @enterprise-agent/cli`: passed
- `npm run build --workspace @enterprise-agent/api`: passed
- `npm run build --workspace @enterprise-agent/web`: passed
- `npm run build --workspace @enterprise-agent/cli`: passed
- `PYTHONPATH=services/agent .venv/bin/pytest services/agent/tests -q`: passed, 39 tests
- `npm run test:auth`: passed
- CLI live checks against API: health, provider config/health, skill detail, memory filter, and filtered CSV audit passed
- Approval resume live check: passed

## Current Score

Approximate implementation score against the 100-point enterprise-agent target: **98/100**.

This is now a Release Candidate for single-tenant enterprise trial deployment. It has a Web + CLI dual-entry control plane, session/task model, cross-session memory fields, Docker startup, smoke test, mock integrations, policy, approval gates, replay/audit/rollback surfaces, runtime tool schema validation, rollback dry-run event consistency, audit filters/export, multi-approval resume coverage, skill version detail/target rollback, scoped memory queries, replay integrity, pgvector-ready memory embeddings, encrypted provider config storage, expiring API token RBAC, Web token login, SSE task event streaming, live API/CLI contract validation, real OpenAI-compatible provider adapter boundary, real read-only GitHub validation, structured redacted logs, operational health/metrics, Prometheus metrics, guarded backup/restore scripts, Tool Call Debug, Provider Stats, Skill Diff, hardened MCP permissions, Docker healthchecks, concurrency-controlled Skill/SOP evolution, repeatable benchmark workflow acceptance, RC release validation, and restore drill evidence.

The remaining gap beyond 98/100 is final production hardening outside this single-tenant RC scope:

- replace token-only RBAC with user accounts, passwordless SSO/OIDC, session expiry, and audit identities
- surface multi-approval resume state more clearly in Web approvals and add operator-focused approval queues
- replace deterministic embeddings with a real embedding provider and benchmark retrieval quality
- expand real-provider adapters beyond the OpenAI-compatible path and add provider-specific cost/rate-limit tables
- add real read-only/test-environment adapters for GitLab, Supabase, Lark, and MCP once policy hardening is accepted
- add OpenTelemetry traces, log shipping, alert rules, and dashboard definitions
- add managed migrations with a schema migration table

## Important Risks / Remaining Work

- Real Lark, Telegram, GitHub/GitLab, Supabase, and MCP calls are adapter boundaries with safe mock behavior until credentials and production policies are configured.
- Provider router preserves a stable multi-provider contract. A real OpenAI-compatible Chat Completions path is verified, but deterministic fallback remains the default unless explicitly enabled.
- Provider secrets are encrypted in control-plane metadata; set `APP_SECRET_KEY` to a stable high-entropy value before production use.
- Approval decisions are recorded and approved tasks resume from persisted `plan_state`; Web approval queue polish remains a usability improvement.
- RBAC is active as single-tenant bearer-token roles; production still needs real identity management and per-user audit identities.
- Production-grade migrations should move to a managed migration tool before multi-environment release.
