# Security Review

Review date: 2026-04-27

## Conclusion

No P0 security blockers found for a single-tenant enterprise trial. P1 items found during RC review were fixed and tested.

## Fixed In RC

- Secret redaction now covers both secret-like object keys and secret-like string values.
- Runtime persistence redacts `tool_calls.input`, `tool_calls.output`, rollback plan input, approval requested payload, and task result tool outputs.
- API-created task event payloads and API responses are redacted before Web/CLI exposure.
- Provider metadata rejects raw token-like metadata by redacting it; provider API keys must use the encrypted `apiKey` field.
- Read-only tools with no side effects are permitted in read-only mode; side-effect tools remain blocked or approval-gated.
- Production/high-risk side-effect tools require approval and rollback strategy.
- Restore execution now requires explicit confirmation.

## Controls

- RBAC roles: `admin`, `operator`, `viewer`.
- Trial bearer tokens support a shared expiry timestamp through `AUTH_TOKEN_EXPIRES_AT`.
- Admin-only endpoints: provider secret config, approval decisions, rollback execute, Skill rollback, memory disable.
- CLI calls API Server only.
- Tool calls go through Tool Registry, policy, event log, and rollback planning.
- MCP servers default to untrusted and need explicit `trusted` plus `allowed_tools`.
- `file.write` writes only generated artifact filenames under `/app/artifacts`; user-provided paths are not used for filesystem writes.
- SQL tools are mock/test-boundary tools; production SQL uses approval request flow.

## Dependency Audit

Command run:

```bash
npm audit --audit-level=high --omit=dev
```

Result: `found 0 vulnerabilities`.

Python dependencies are pinned in `services/agent/requirements.txt`; no bundled Python vulnerability scanner is installed in this repo.

## Residual Risks

- Token RBAC should become OIDC/SSO with user identity, session expiry, and per-user audit attribution before broad multi-user rollout.
- This RC has no admin password database. If password login is added, use bcrypt or stronger hashing and never store plaintext passwords.
- Provider and external adapter secrets should be moved to managed secret storage in cloud deployments.
- Log shipping and alerting are not bundled; operators must configure platform log retention.
- Real external write adapters should remain disabled until test-environment credentials and rollback acceptance are completed.

## Operator Rules

- Do not paste API keys into task descriptions, session messages, Skill content, or tool input.
- Store provider keys in `.env` or encrypted provider config only.
- Redirect `docker compose config` output to a local file when running in environments with secrets.
- Keep `APP_SECRET_KEY` stable; rotating it invalidates encrypted provider configs unless re-entered.
