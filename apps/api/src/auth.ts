export type Role = "admin" | "operator" | "viewer";

export interface AuthContext {
  role: Role;
  authenticated: boolean;
  expiresAt?: string;
}

const roleRank: Record<Role, number> = {
  viewer: 1,
  operator: 2,
  admin: 3
};

export function resolveAuthContext(authorization: string | undefined, env: NodeJS.ProcessEnv = process.env): AuthContext {
  const tokens = [
    { role: "admin" as const, value: env.ADMIN_API_TOKEN },
    { role: "operator" as const, value: env.OPERATOR_API_TOKEN },
    { role: "viewer" as const, value: env.VIEWER_API_TOKEN }
  ].filter((token) => token.value);

  if (!tokens.length) return { role: "admin", authenticated: true };
  if (isExpired(env.AUTH_TOKEN_EXPIRES_AT)) return { role: "viewer", authenticated: false, expiresAt: env.AUTH_TOKEN_EXPIRES_AT };
  const bearer = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : "";
  const matched = tokens.find((token) => token.value === bearer);
  if (!matched) return { role: "viewer", authenticated: false };
  return { role: matched.role, authenticated: true, expiresAt: env.AUTH_TOKEN_EXPIRES_AT };
}

function isExpired(expiresAt?: string) {
  if (!expiresAt) return false;
  const timestamp = Date.parse(expiresAt);
  return Number.isFinite(timestamp) && Date.now() >= timestamp;
}

export function hasRole(role: Role, required: Role) {
  return roleRank[role] >= roleRank[required];
}

export function requiredRoleFor(method: string, url: string): Role {
  const path = url.split("?")[0];
  if (method === "GET") return "viewer";
  if (
    /^\/providers\/[^/]+\/config$/.test(path) ||
    /^\/approvals\/[^/]+\/decide$/.test(path) ||
    /^\/rollback-plans\/[^/]+\/execute$/.test(path) ||
    /^\/skills\/[^/]+\/rollback$/.test(path) ||
    /^\/memories\/[^/]+\/disable$/.test(path)
  ) {
    return "admin";
  }
  return "operator";
}
