# Enterprise Agent v0.1.0-rc.1 Release Notes

Release date: 2026-04-27

## Release Intent

This is a Release Candidate for single-tenant enterprise trial deployment. Scope is frozen around the control-plane Agent system: Web Console, API Server, CLI, Agent Runtime, memory, Skills/SOP governance, subagents, Tool Registry, policy, approval, replay, audit, rollback, provider routing, MCP/mock external adapters, Docker deployment, and operations handoff.

No non-delivery features were added in this RC pass.

## Delivery Confidence

Current delivery confidence score: **98/100**.

P0 blockers: none found.

P1 items closed in this RC:

- Secret-like values are now redacted from Runtime logs/events, persisted `tool_calls`, rollback plans, approval payloads, task results, API-created event payloads, and API responses used by the Web Console/CLI.
- Read-only/no-side-effect tools are no longer blocked merely because the parent task is production/high-risk; side-effect and production/high-risk tools still require approval.
- New `release:check` validates secret redaction, concurrent task execution, production SQL approval, runtime restart recovery, approval resume from persisted `plan_state`, rollback-plan presence, and metrics.
- Backup output now uses `pg_dump --clean --if-exists`, making restore viable into an initialized target database.
- Restore now supports `--check` and requires `CONFIRM_RESTORE=I_UNDERSTAND_THIS_OVERWRITES_DATABASE` before destructive execution.
- Provider tokens were removed from explicit Compose environment expansion where `env_file` can supply them.
- Trial bearer tokens can now be bounded with `AUTH_TOKEN_EXPIRES_AT`.

## Verified Paths

- Public clone path: `cp .env.example .env`, `npm ci`, `docker compose up -d --build`, mock smoke, acceptance workflows, and release checks.
- Docker Compose startup with healthchecks.
- Mock provider deterministic planning and execution.
- Real-provider adapter path remains available through `.env` and `npm run smoke:real-provider`; this RC run skipped live provider spend because no provider key was present in the process environment.
- Five Spec benchmark workflows plus Supabase production/test SQL and MCP safety workflow.
- Replay integrity, audit CSV, rollback dry-run/execute, Skill rollback, memory scope retrieval, RBAC/authz, CLI smoke, Web build.
- Backup and restore drill into an isolated Compose project.

## Still Mocked

- Lark, Telegram, GitLab, Supabase, and MCP external executions remain mock/safe adapter boundaries.
- GitHub write operations remain mock; read-only GitHub repo status has a real optional path.
- Embeddings use deterministic local fallback unless a real embedding provider is wired behind the existing boundary.

## Known Non-Blocking Gaps

- Token RBAC is acceptable for single-tenant trial, but GA multi-user rollout should add OIDC/SSO, session expiry, and per-user audit identity.
- Migrations are idempotent SQL files plus health checks; a managed migration runner should be added before multi-environment release trains.
- Observability exposes structured logs and metrics, but OpenTelemetry traces, alert rules, and dashboards are not bundled.
