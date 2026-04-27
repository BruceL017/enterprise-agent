export type RiskLevel = "low" | "medium" | "high" | "critical";
export type EnvironmentName = "test" | "production";
export type PermissionMode = "read_only" | "workspace_write" | "approval_required" | "admin_full_access";

export interface ToolManifest {
  name: string;
  owner: string;
  riskLevel: RiskLevel;
  environment: EnvironmentName;
  approvalRequired: boolean;
  rollbackStrategy: "none" | "transaction" | "reverse_sql" | "revert_commit" | "version_restore" | "compensation";
  description: string;
  timeoutSeconds: number;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
}
