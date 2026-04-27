# Enterprise Agent Runbook

## Start

```bash
cp .env.example .env
npm ci
docker compose config >/tmp/enterprise-agent-compose-config.txt
docker compose up -d --build
npm run smoke
```

Open:

- Web Console: http://localhost:5173
- API health: http://localhost:3001/health
- Runtime health: http://localhost:8000/health

## Configure Provider Keys

Put provider secrets in `.env`, not inline shell commands that could be captured in terminal history.

```bash
ENABLE_REAL_PROVIDER_CALLS=true
LLM_PROVIDER=OpenAI
LLM_API_KEY=<provider_key>
LLM_MODEL=<model>
LLM_BASE_URL=<chat_completions_url>
```

Then restart:

```bash
docker compose up -d --force-recreate agent-runtime api web
npm run smoke:real-provider
```

## Configure External Adapters

- GitHub read-only: set `GITHUB_READONLY_REPO` and `GITHUB_READONLY_TOKEN` in `.env`.
- Lark, Telegram, GitLab, Supabase, and MCP remain mock/safe boundaries until test credentials and policy approval are supplied.
- MCP servers default to untrusted; register only explicit `trusted` servers with `allowed_tools`.

## Logs

```bash
docker compose logs -f api
docker compose logs -f agent-runtime
docker compose logs -f web
```

Runtime structured logs include `task_id`, `session_id`, `tool_call_id`, `trace_id`, and `error_category` where available.

## Web Login Failure

1. Confirm the Web Console points to `http://localhost:3001`.
2. Confirm `ADMIN_API_TOKEN`, `OPERATOR_API_TOKEN`, or `VIEWER_API_TOKEN` is set when RBAC is enabled.
3. Confirm `AUTH_TOKEN_EXPIRES_AT` is empty or in the future.
4. Run `curl -H "Authorization: Bearer <token>" http://localhost:3001/auth/me`.

## Health And Metrics

```bash
npm run cli -- ops health
npm run cli -- ops metrics
npm run cli -- ops migrations
curl -fsS http://localhost:3001/ops/metrics/prometheus
```

## Failed Task Triage

```bash
npm run cli -- task status <task_id>
npm run cli -- task replay <task_id>
npm run cli -- audit --task <task_id>
```

Check `error_category`: `user_error`, `tool_error`, `provider_error`, `provider_timeout`, `provider_rate_limited`, `policy_blocked`, or `system_error`.

## Approval

```bash
npm run cli -- approvals list
npm run cli -- approvals approve <approval_id>
npm run cli -- approvals reject <approval_id>
```

Approval resume must continue from persisted `plan_state` and `pending_tool_index`; use replay to verify `approval.resumed`.

## Rollback

```bash
npm run cli -- rollback list
npm run cli -- rollback dry-run <rollback_plan_id>
npm run cli -- rollback execute <rollback_plan_id>
```

Rollback execution writes `rollback.executed` to `task_events`.

## Backup And Restore

```bash
npm run ops:backup
npm run ops:restore -- --check backups/<backup.sql>
CONFIRM_RESTORE=I_UNDERSTAND_THIS_OVERWRITES_DATABASE npm run ops:restore -- backups/<backup.sql>
```

Restore is destructive. Run `--check` first and confirm target database before execution.

## Upgrade

```bash
npm run ops:backup
docker compose config >/tmp/enterprise-agent-compose-config.txt
docker compose build --dry-run
docker compose up -d --build
npm run smoke
npm run release:check
```

## Provider Failure

1. Check `npm run cli -- providers health`.
2. Check `/providers/stats` for fallback counts, tokens, cost, and last seen time.
3. Confirm `.env` has provider key, model, base URL, timeout, retry, and rate-limit settings.
4. If real provider is down, keep mock fallback enabled unless the task explicitly requires live model failure.

## DB Failure

1. Check `docker compose ps`.
2. Run `docker compose logs -f postgres`.
3. Run `npm run cli -- ops migrations`.
4. Restore from the latest backup only after confirming target environment.

## Approval Stuck

1. Run `npm run cli -- approvals list`.
2. Check task replay for `approval.requested` and `approval.resumed`.
3. If the approval was rejected, the task should be terminal failed.
4. If approved but not resumed, run `npm run cli -- task run <task_id>` and verify it continues from `plan_state`.

## Rollback Failure

1. Run `npm run cli -- rollback dry-run <rollback_plan_id>`.
2. Confirm the plan is still `planned`.
3. Run `npm run cli -- task replay <task_id>` to verify previous tool side effects.
4. If compensation is manual, write the manual compensation result back to the task audit trail.

## Docker Startup Failure

1. Run `docker compose config >/tmp/enterprise-agent-compose-config.txt`.
2. Run `docker compose ps`.
3. Check `docker compose logs -f postgres`, then `agent-runtime`, then `api`, then `web`.
4. Confirm host port `55432` is free for Postgres.

## CLI Connection Failure

1. Confirm `AGENT_API_BASE_URL` defaults to `http://localhost:3001` or is set correctly.
2. Confirm `AGENT_API_TOKEN` matches the intended role token.
3. Run `npm run cli -- health`.

## Disable High-Risk Tools

Set tasks to `read_only` or `approval_required`, keep production tasks high-risk, and do not mark MCP servers trusted without a manifest and `allowed_tools`.
