# Quickstart

This flow verifies a fresh clone in mock mode. It does not require real provider keys or external SaaS credentials.

## Requirements

- Docker Desktop or Docker Engine with Docker Compose
- Node.js 20+
- Python 3.11-3.13 only if you want to run local Runtime unit tests with `npm run test:python`

## 5-10 Minute Verification

```bash
git clone <repo-url>
cd <repo>
cp .env.example .env
npm ci
docker compose config
docker compose up -d --build
```

Open:

- Web Console: http://localhost:5173
- API health: http://localhost:3001/health
- Runtime health: http://localhost:8000/health

With the default `.env`, no API tokens are set and the local control plane runs in development admin mode. If you set `ADMIN_API_TOKEN`, paste that token into the Web Console login bar and set `AGENT_API_TOKEN` for CLI commands.

## Run A Mock Task

```bash
npm run cli -- task create "Public demo task" --description "Use memory, skills, a safe mock tool, replay, audit, and rollback dry-run."
npm run smoke
```

The smoke test creates and runs a task through the API Server, Runtime, Tool Registry, Policy Engine, Replay/Audit path, and rollback dry-run path.

## Inspect Results

```bash
npm run cli -- task list
npm run cli -- audit --format json
npm run cli -- ops health
npm run cli -- providers health
```

For a task id returned by the CLI or smoke output:

```bash
npm run cli -- task replay <task_id>
```

For a rollback plan id returned by task detail or audit:

```bash
npm run cli -- rollback dry-run <rollback_plan_id>
```

## Run The Public Demo Acceptance Suite

```bash
npm run acceptance:workflows
npm run release:check
```

These tests cover benchmark mock workflows, approval gates, rollback planning, Runtime restart recovery, secret redaction, metrics, and replay integrity.

## Optional Real Provider Mode

Real provider calls are disabled by default. To test an OpenAI-compatible provider, put credentials in `.env` only:

```bash
ENABLE_REAL_PROVIDER_CALLS=true
LLM_PROVIDER=OpenAI
LLM_API_KEY=your_provider_key_here
LLM_MODEL=your_model_here
LLM_BASE_URL=https://your-provider.example/v1/chat/completions
```

Then run:

```bash
docker compose up -d --force-recreate agent-runtime api web
npm run smoke:real-provider
```

Do not commit `.env` after this.

## Common Fixes

- If `npm run cli -- health` fails, check `docker compose ps` and `docker compose logs -f api`.
- If Postgres is not healthy, ensure host port `55432` is free or change `POSTGRES_HOST_PORT` in `.env`.
- If Web login fails after enabling tokens, verify `AUTH_TOKEN_EXPIRES_AT` is empty or in the future.
- If provider smoke falls back to mock, check `ENABLE_REAL_PROVIDER_CALLS`, `LLM_API_KEY`, model, base URL, and provider health.
