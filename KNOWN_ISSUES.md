# Known Issues

Release: `v0.1.0-rc.1`

## Non-Blocking For Single-Tenant Trial

- Authentication is single-tenant bearer-token RBAC (`admin`, `operator`, `viewer`), not OIDC/SSO. Set `AUTH_TOKEN_EXPIRES_AT` for trial tokens and place the service behind a trusted network boundary or reverse proxy.
- There is no admin password database in this RC. If password login is added later, passwords must be hashed with bcrypt or stronger and must not be stored in plaintext.
- Migrations are idempotent SQL files mounted for fresh Docker databases plus `/ops/migrations` checks. Add a managed migration runner before multiple production environments.
- Observability includes structured JSON logs and metrics endpoints, but not bundled OpenTelemetry traces, alert rules, or dashboards.
- Lark, Telegram, GitLab, Supabase real execution, and MCP real external execution remain mock/safe adapter boundaries until test-environment credentials, policy review, and rollback acceptance are complete.
- Embeddings use deterministic local fallback vectors unless a real embedding provider is wired behind the existing boundary.

## Workarounds

- For identity: configure `ADMIN_API_TOKEN`, `OPERATOR_API_TOKEN`, `VIEWER_API_TOKEN`, `AGENT_API_TOKEN`, and `AUTH_TOKEN_EXPIRES_AT`; rotate tokens after UAT or incident response.
- For observability: collect Docker logs and scrape `/ops/metrics/prometheus`.
- For migration safety: run `npm run ops:backup` before deploy, then `docker compose up -d --build`, `npm run smoke`, and `npm run release:check`.
- For external systems: keep production write credentials absent until the corresponding adapter has a rollback-tested sandbox path.
