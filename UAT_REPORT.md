# UAT Report

Date: 2026-04-27

## Summary

UAT passed for the RC control-plane scope using Docker Compose, mock/safe adapters, deterministic provider fallback, and existing real-provider adapter boundary.

## Command

```bash
npm run acceptance:workflows
npm run release:check
```

Both passed.

## Scenarios

| Scenario | Result | Evidence |
| --- | --- | --- |
| Recall historical bug, read SOP, fix, generate HTML demo | Passed | `acceptance:workflows` asserts GitHub mock branch/commit, `file.write`, artifact, replay integrity |
| Competitive report written to Lark document | Passed | `lark.write_doc` executed through Tool Registry/policy/event/rollback chain |
| Subagents from operations/product/engineering produce critique | Passed | Task result includes all three subagent roles |
| Update Skills and return status/version | Passed | Skill version created and visible through Skill APIs |
| Roll back previous Skill/SOP/Workflow/Artifact version | Passed | Rollback dry-run/execute and Skill rollback validated |
| Supabase test SQL automatic execution | Passed | `supabase.execute_test_sql` executed in test mode with rollback plan |
| Supabase production SQL approval | Passed | Production/high-risk task entered approval, resumed from persisted state, completed after approvals |
| MCP safe call and audit/replay | Passed | `mcp.call_tool` executed through mock MCP boundary and task events |
| Runtime restart recovery | Passed | `release:check` restarted `agent-runtime` while task waited for approval, then resumed to completion |
| Secret redaction | Passed | `release:check` created a task containing a secret-like string and verified task detail, replay, and audit responses did not expose it |
| Concurrent task smoke/load | Passed | `release:check` ran three concurrent tasks to completion |

## Real Provider

The OpenAI-compatible provider path is implemented and has a dedicated smoke command:

```bash
npm run smoke:real-provider
```

This RC run did not execute a live provider call because no provider key was present in the process environment. To run it, set provider values in `.env` and recreate `agent-runtime`, `api`, and `web`.

## Audit And Rollback

UAT scenarios produced append-only `task_events`, `tool_calls`, `rollback_plans`, replay integrity checks, audit CSV checks, rollback dry-runs, and rollback execution events.

## Acceptance Decision

Approved for single-tenant enterprise trial with the residual risks listed in `SECURITY_REVIEW.md` and `RELEASE_NOTES.md`.
