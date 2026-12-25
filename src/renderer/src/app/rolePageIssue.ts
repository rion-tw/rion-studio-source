import type { RoleStatus } from "../../../shared/types";

export type RolePageIssue = "crashed" | "unresponsive";

export function getRolePageIssue(status: RoleStatus | undefined): RolePageIssue | undefined {
  if (status?.state !== "running") return undefined;
  if (status.issueReason === "runtime-crashed") return "crashed";
  return status.pageHealth === "unresponsive" ? "unresponsive" : undefined;
}
