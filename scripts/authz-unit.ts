import { hasRole, requiredRoleFor, resolveAuthContext } from "../apps/api/src/auth.js";
import { decideToolPolicy } from "../apps/api/src/policy.js";
import { redactSecrets } from "../apps/api/src/redaction.js";
import { findTool } from "../apps/api/src/toolRegistry.js";
import { readFileSync } from "node:fs";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

const env = {
  ADMIN_API_TOKEN: "admin-token",
  OPERATOR_API_TOKEN: "operator-token",
  VIEWER_API_TOKEN: "viewer-token"
} as NodeJS.ProcessEnv;
const providerLikeSecret = "sk-" + "abcdefghijklmnopqrstuvwxyz";
const githubLikeSecret = "ghp_" + "abcdefghijklmnopqrstuvwxyz123456";

assert(resolveAuthContext("Bearer admin-token", env).role === "admin", "admin token did not resolve");
assert(resolveAuthContext("Bearer operator-token", env).role === "operator", "operator token did not resolve");
assert(resolveAuthContext("Bearer viewer-token", env).role === "viewer", "viewer token did not resolve");
assert(resolveAuthContext("Bearer nope", env).authenticated === false, "invalid token should not authenticate");
assert(
  resolveAuthContext("Bearer admin-token", { ...env, AUTH_TOKEN_EXPIRES_AT: "2000-01-01T00:00:00.000Z" } as NodeJS.ProcessEnv).authenticated === false,
  "expired deployment token should not authenticate"
);
assert(
  resolveAuthContext("Bearer admin-token", { ...env, AUTH_TOKEN_EXPIRES_AT: "2999-01-01T00:00:00.000Z" } as NodeJS.ProcessEnv).authenticated === true,
  "future deployment token expiry should authenticate"
);
assert(hasRole("admin", "operator"), "admin should include operator");
assert(hasRole("operator", "viewer"), "operator should include viewer");
assert(!hasRole("viewer", "operator"), "viewer should not include operator");
assert(requiredRoleFor("GET", "/tasks") === "viewer", "GET should require viewer");
assert(requiredRoleFor("POST", "/tasks") === "operator", "task creation should require operator");
assert(requiredRoleFor("POST", "/approvals/123/decide") === "admin", "approval decision should require admin");
assert(requiredRoleFor("POST", "/providers/openai/config") === "admin", "provider config should require admin");
assert(
  decideToolPolicy({
    tool: findTool("github.get_repo_status")!,
    taskEnvironment: "test",
    taskRiskLevel: "low",
    permissionMode: "read_only"
  }).allowed,
  "read_only mode should allow no-side-effect read tools"
);
assert(
  !decideToolPolicy({
    tool: findTool("file.write")!,
    taskEnvironment: "test",
    taskRiskLevel: "low",
    permissionMode: "read_only"
  }).allowed,
  "read_only mode should block side-effect tools"
);
assert(
  JSON.stringify(redactSecrets({ note: `use ${providerLikeSecret}`, nested: { token: githubLikeSecret } })) ===
    JSON.stringify({ note: "use [redacted]", nested: { token: "[redacted]" } }),
  "secret redaction should cover secret-like strings and keys"
);

const smokeScript = readFileSync(new URL("./smoke.mjs", import.meta.url), "utf8");
assert(smokeScript.includes("AGENT_API_TOKEN"), "smoke script should send AGENT_API_TOKEN when RBAC is enabled");

console.log("Authz unit test passed");
