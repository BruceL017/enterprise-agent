# Deployment Guide

## Version

Current release: `v0.1.0-rc.1`

## Requirements

- Docker and Docker Compose
- Node.js 20+
- Python 3.11+ virtualenv for local Runtime tests, or Docker for Runtime execution

## Local Deployment

```bash
cp .env.example .env
npm ci
docker compose config >/tmp/enterprise-agent-compose-config.txt
docker compose up -d --build
npm run smoke
npm run acceptance:workflows
npm run release:check
```

## Cloud VM Deployment

1. Copy the repository to the VM.
2. Create `.env` from `.env.example`.
3. Run `npm ci`.
4. Set at minimum:

```bash
POSTGRES_PASSWORD=<strong_password>
APP_SECRET_KEY=<stable_high_entropy_key>
ADMIN_API_TOKEN=<admin_token>
OPERATOR_API_TOKEN=<operator_token>
VIEWER_API_TOKEN=<viewer_token>
AGENT_API_TOKEN=<operator_or_admin_token_for_cli>
AUTH_TOKEN_EXPIRES_AT=<ISO_timestamp_for_trial_expiry>
```

5. Start and verify:

```bash
docker compose config >/tmp/enterprise-agent-compose-config.txt
docker compose up -d --build
npm run cli -- ops health
npm run smoke
```

## Real Provider Deployment

Use `.env`:

```bash
ENABLE_REAL_PROVIDER_CALLS=true
LLM_PROVIDER=OpenAI
LLM_API_KEY=<provider_key>
LLM_MODEL=<model>
LLM_BASE_URL=<chat_completions_url>
```

Then:

```bash
docker compose up -d --force-recreate agent-runtime api web
npm run smoke:real-provider
```

## Upgrade

```bash
npm run ops:backup
docker compose config >/tmp/enterprise-agent-compose-config.txt
docker compose build --dry-run
docker compose up -d --build
npm run smoke
npm run release:check
```

## Release Rollback

1. Keep the previous image/tag or working tree available.
2. Restore the previous application version.
3. If data rollback is needed, restore a verified backup:

```bash
npm run ops:restore -- --check backups/<backup.sql>
CONFIRM_RESTORE=I_UNDERSTAND_THIS_OVERWRITES_DATABASE npm run ops:restore -- backups/<backup.sql>
```

4. Re-run:

```bash
npm run smoke
npm run cli -- ops health
```

## Post-Deploy Verification

```bash
docker compose ps
npm run cli -- ops health
npm run cli -- providers health
npm run smoke
npm run acceptance:workflows
```

## Ports

- Web: `5173`
- API: `3001`
- Runtime: `8000`
- Postgres host port: `55432`
