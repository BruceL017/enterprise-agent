# Production Notes

This repository is safe to publish and run as a single-tenant trial after local secrets are excluded. Before broad production use, complete the controls below.

## Secrets

- Store secrets in Vault, AWS Secrets Manager, GCP Secret Manager, Azure Key Vault, or an equivalent service.
- Do not commit `.env`.
- Rotate any credential exposed in terminal history, issue comments, screenshots, task text, or local artifacts.
- Keep `APP_SECRET_KEY` stable. Changing it invalidates encrypted provider configs unless they are re-entered.

## Identity And Access

- The RC uses bearer-token RBAC for `admin`, `operator`, and `viewer`.
- Set `AUTH_TOKEN_EXPIRES_AT` for trial expiry.
- Put the service behind TLS and a trusted reverse proxy.
- Add OIDC/SSO and per-user audit attribution before broad multi-user rollout.

## External Systems

- Keep real production write credentials absent until sandbox tests prove policy, approval, audit, and rollback behavior.
- Register MCP servers only after a manifest review.
- Treat external MCP tools as untrusted by default.

## Data Protection

- Run `npm run ops:backup` before upgrades.
- Run `npm run ops:restore -- --check <backup.sql>` before destructive restore.
- Retain `task_events`, `tool_calls`, `rollback_plans`, `memories`, `skill_versions`, and artifacts according to the organization's audit policy.

## Network And Runtime

- Restrict API and Runtime ports at the network layer.
- Tighten CORS at the reverse proxy for production domains.
- Scrape `/ops/metrics/prometheus` and ship structured Docker logs to the organization's log platform.
- Add alerting for provider failure rate, approval backlog, task failure rate, DB health, and queue backlog.

