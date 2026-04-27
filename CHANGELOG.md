# Changelog

## v0.1.0-rc.1 - 2026-04-27

### Fixed

- Redacted secret-like values from Runtime persistence paths (`tool_calls`, rollback plans, approvals, task result payloads) and API response paths used by Web/CLI.
- Redacted secret-like values from generated HTML artifacts and API replay/audit/rollback proxy responses.
- Added string-pattern redaction for common API key and bearer token formats, not only secret-like object keys.
- Corrected production/high-risk policy handling so no-side-effect read/analyze tools can run, while side-effect and production/high-risk tools remain approval-gated.
- Made backup dumps restorable into initialized databases with `pg_dump --clean --if-exists`.
- Added guarded restore execution with `--check` mode and explicit confirmation.
- Added optional `AUTH_TOKEN_EXPIRES_AT` enforcement for single-tenant trial bearer tokens.

### Added

- Public GitHub readiness docs: `LICENSE`, `SECURITY.md`, `QUICKSTART.md`, `CONTRIBUTING.md`, `docs/public-demo.md`, and `docs/production-notes.md`.
- `npm run release:check` for RC delivery validation: secret redaction, concurrent task smoke, production SQL approval, Runtime restart recovery, approval resume, rollback-plan presence, and metrics.
- Extended workflow acceptance to cover Supabase test SQL auto-execution, production SQL approval/resume, and MCP safe-call auditability.
- Release handoff docs: `RELEASE_NOTES.md`, `RUNBOOK.md`, `DEPLOYMENT.md`, `BACKUP_RESTORE.md`, `SECURITY_REVIEW.md`, and `UAT_REPORT.md`.
- GitHub upload checklist and known-issues docs: `PRE_RELEASE_CHECKLIST.md` and `KNOWN_ISSUES.md`.

### Changed

- Package version is now `0.1.0-rc.1`.
- Clone verification docs now include `npm ci`, mock mode, optional real-provider mode, and public no-secret rules.
- `.env.example` comments now explicitly mark mock defaults and placeholder-only secret handling.
- Docker Compose relies on `.env`/`env_file` for provider secrets instead of explicitly expanding provider token values in the service environment block.

### Validation

- Unit, integration, CLI, smoke, UAT, release-check, Docker startup, Web build, dependency audit, backup, and isolated restore drill passed on 2026-04-27.
