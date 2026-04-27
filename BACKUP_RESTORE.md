# Backup And Restore

## Backup

```bash
npm run ops:backup
npm run ops:backup -- backups/manual.sql
```

The backup script runs:

```bash
pg_dump --clean --if-exists -U <user> <database>
```

This makes the dump restorable into an initialized database by dropping existing objects first.

## Restore Check

```bash
npm run ops:restore -- --check backups/<backup.sql>
```

This verifies file presence, size, and target metadata without writing to the database.

## Restore Execute

```bash
CONFIRM_RESTORE=I_UNDERSTAND_THIS_OVERWRITES_DATABASE npm run ops:restore -- backups/<backup.sql>
```

Restore is destructive. It uses `psql -v ON_ERROR_STOP=1`.

## RC Restore Drill Result

On 2026-04-27, restore was tested into an isolated Compose project:

```bash
COMPOSE_PROJECT_NAME=enterprise-agent-restore-drill POSTGRES_HOST_PORT=55433 docker compose up -d postgres
COMPOSE_PROJECT_NAME=enterprise-agent-restore-drill POSTGRES_HOST_PORT=55433 CONFIRM_RESTORE=I_UNDERSTAND_THIS_OVERWRITES_DATABASE npm run ops:restore -- backups/rc-verification.sql
COMPOSE_PROJECT_NAME=enterprise-agent-restore-drill POSTGRES_HOST_PORT=55433 docker compose exec -T postgres psql -U agent enterprise_agent -tAc "select (select count(*) from task_events) > 0 and (select count(*) from skill_versions) > 0;"
```

Result: restore completed and validation returned `t`.

## Retention Policy

Recommended minimum for trial deployments:

- `task_events`: retain indefinitely for audit unless explicitly exported and archived.
- `tool_calls`: retain indefinitely with redacted payloads.
- `rollback_plans`: retain at least as long as related artifacts and external side effects exist.
- `memories`: retain enabled versions indefinitely; disabled memories remain for audit.
- `skill_versions`: retain all versions; rollback depends on version history.
- `artifacts`: retain at least 90 days locally, then archive to object storage when available.

## Migration Failure Rollback

1. Stop API/Web/Runtime traffic.
2. Keep Postgres running.
3. Restore the latest verified backup.
4. Re-deploy the previous application version.
5. Run `npm run smoke` and `npm run cli -- ops health`.

Do not delete Docker volumes during rollback unless an operator explicitly chooses a full environment rebuild.
