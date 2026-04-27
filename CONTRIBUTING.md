# Contributing

## Scope

This release candidate is in feature freeze. Contributions should focus on:

- P0/P1 bug fixes
- security fixes
- deployment and documentation fixes
- regression tests
- operational reliability

Avoid large rewrites, new frameworks, or unrelated refactors.

## Local Setup

```bash
cp .env.example .env
npm ci
python3.11 -m venv .venv
.venv/bin/pip install -r services/agent/requirements.txt
docker compose up -d --build
```

## Checks

Run the smallest relevant test first, then the release checks before submitting:

```bash
npm run typecheck
npm run test
npm run smoke
npm run acceptance:workflows
npm run release:check
npm run build
```

## Safety Rules

- Do not commit `.env`, logs, backups, database dumps, artifacts with real data, `node_modules`, `.venv`, `dist`, or `__pycache__`.
- Do not paste real API keys into tests, fixtures, docs, task descriptions, or screenshots.
- Keep CLI behavior routed through the API Server.
- Keep tools routed through Tool Registry, Policy Engine, Approval, Replay/Audit, and Rollback.
- Do not bypass production/high-risk approval gates.

## Style

- Match existing TypeScript and Python style.
- Keep changes narrowly scoped.
- Add or update tests for behavior changes.
- Prefer synthetic fixture data.
