import type { EnvironmentName, PermissionMode, RiskLevel, ToolManifest } from "./types.js";

const riskRank: Record<RiskLevel, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4
};

export interface PolicyDecision {
  allowed: boolean;
  requiresApproval: boolean;
  reason: string;
}

export function decideToolPolicy(params: {
  tool: ToolManifest;
  taskEnvironment: EnvironmentName;
  taskRiskLevel: RiskLevel;
  permissionMode: PermissionMode;
}): PolicyDecision {
  const { tool, taskEnvironment, taskRiskLevel, permissionMode } = params;

  if (permissionMode === "read_only" && tool.rollbackStrategy !== "none") {
    return { allowed: false, requiresApproval: false, reason: "read_only mode blocks side-effect tools" };
  }

  if (permissionMode === "admin_full_access") {
    return { allowed: true, requiresApproval: false, reason: "admin_full_access explicitly allows execution" };
  }

  const sideEffect = tool.rollbackStrategy !== "none";
  const isProduction = tool.environment === "production" || (taskEnvironment === "production" && sideEffect);
  const isHighRisk = riskRank[tool.riskLevel] >= 3 || (riskRank[taskRiskLevel] >= 3 && sideEffect);

  if (permissionMode === "approval_required" || tool.approvalRequired || isProduction || isHighRisk) {
    return { allowed: true, requiresApproval: true, reason: "production or high-risk action requires approval" };
  }

  return { allowed: true, requiresApproval: false, reason: "test or low-risk action may execute automatically" };
}
