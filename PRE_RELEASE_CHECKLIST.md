# Pre-Release Checklist

Run this before uploading to GitHub or cutting a release tag.

## Repository Hygiene

- [ ] No `.env` file committed; only `.env.example`.
- [ ] No real API keys, tokens, cookies, private keys, SQL dumps, logs, or local database files.
- [ ] `node_modules`, `.venv`, `dist`, `__pycache__`, `.pytest_cache`, `artifacts/*`, and `backups/*` are ignored.
- [ ] Generated artifacts and backup dumps are removed or left ignored with only `.gitkeep` placeholders.
- [ ] `package-lock.json` matches npm workspaces.

## Required Verification

```bash
docker compose config >/tmp/enterprise-agent-compose-config.txt
docker compose build --dry-run
docker compose up -d --build
npm run typecheck
npm run test
npm run test:python
npm run test:cli
npm run smoke
npm run acceptance:workflows
npm run release:check
npm run build
npm audit --audit-level=high --omit=dev
```

`python3 smoke-test.py` is not present in this repository; `npm run smoke` is the supported equivalent.

## Production Trial Configuration

- [ ] Set strong `POSTGRES_PASSWORD`.
- [ ] Set stable high-entropy `APP_SECRET_KEY`.
- [ ] Set `ADMIN_API_TOKEN`, `OPERATOR_API_TOKEN`, `VIEWER_API_TOKEN`, `AGENT_API_TOKEN`.
- [ ] Set `AUTH_TOKEN_EXPIRES_AT` for trial token expiry.
- [ ] Configure provider keys only in `.env` or encrypted provider config, not in task text or docs.
- [ ] Keep real external write adapters disabled until sandbox rollback acceptance.

## Release

- [ ] Suggested tag: `v0.1.0-rc.1`.
- [ ] Release name: `Enterprise Agent v0.1.0-rc.1`.
- [ ] First milestone: `v0.2 Production Hardening`.
- [ ] First issue: `Add OIDC/SSO, managed migrations, and OpenTelemetry dashboards before broad GA`.
