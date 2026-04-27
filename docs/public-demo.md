# Public Demo Mode

Public demo mode is the default when `.env` contains no provider keys or external adapter credentials.

## What Runs For Free

- Web Console on http://localhost:5173
- API Server on http://localhost:3001
- Agent Runtime on http://localhost:8000
- PostgreSQL with pgvector schema
- Mock provider fallback
- Mock Lark, Telegram, GitLab, Supabase, MCP, and write-side GitHub adapter behavior
- Tool Registry, Policy Engine, Approval, Replay, Audit, and Rollback planning

## Verification Commands

```bash
cp .env.example .env
npm ci
docker compose up -d --build
npm run smoke
npm run acceptance:workflows
npm run release:check
```

## Demo Tasks

Use the Web Console or CLI:

```bash
npm run cli -- task create "Mock Lark report" --description "Create a competitor research report and publish it through the mock Lark document adapter."
npm run cli -- task create "Production SQL approval" --description "Request Supabase production SQL approval and continue only after approval."
npm run cli -- task create "Subagent critique" --description "Ask operations, product, and engineering subagents for opposing views and summarize."
```

All external side effects stay inside mock adapters unless explicit real credentials and real-provider settings are configured.

## Expected Safety Behavior

- Production/high-risk side-effect operations request approval.
- Side-effect tool calls create rollback plans.
- Replay and audit events are append-only.
- Secret-like values are redacted from events, tool calls, rollback plans, and API responses.

