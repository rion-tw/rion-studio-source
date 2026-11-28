import { allowsMacroSource } from "../../../../shared/macroExecution";
import type {
  LaunchWorkspace,
  Macro,
  MacroRunStatus,
  Role,
  RoleStatus
} from "../../../../shared/types";
import { findMacroIdsWithUnassignedDependency } from "../../../../shared/macroDependencies";
import { projectWorkspaceContent, type WorkspaceContentProjection } from "../../app/workspaceContent";
import { isMacroRunActive } from "../macros/macroUtils";

interface DashboardSummary {
  runningMacros: number;
  runningRoles: number;
  totalMacros: number;
  totalRoles: number;
  workspaceCount: number;
}

interface DashboardSummaryInput {
  macroStatuses: MacroRunStatus[];
  macros: Macro[];
  roleStatuses: RoleStatus[];
  roles: Role[];
  workspaces: LaunchWorkspace[];
}

export interface DashboardRoleItem {
  action: DashboardRoleActionState;
  role: Role;
  status?: RoleStatus;
}

export interface DashboardRoleActionState {
  disabled: boolean;
  isBusy: boolean;
}

export interface DashboardWorkspaceItem {
  action: DashboardWorkspaceActionState;
  content: WorkspaceContentProjection;
  isRunning: boolean;
  workspace: LaunchWorkspace;
}

export interface DashboardWorkspaceActionState {
  disabled: boolean;
  isBusy: boolean;
}

export interface DashboardMacroItem {
  action: DashboardMacroActionState;
  assignedCount: number;
  macro: Macro;
  runningCount: number;
}

type DashboardMacroActionKind = "start" | "stop";

export interface DashboardMacroActionState {
  disabled: boolean;
  disabledReason?:
    | "automationUnavailable"
    | "roleRestartRequired"
    | "macroDisabled"
    | "noRoles"
    | "runtimeNotActive"
    | "rolesNotRunning"
    | "unassignedDependency";
  isBusy: boolean;
  isRunning: boolean;
  kind: DashboardMacroActionKind;
}

export function createDashboardSummary({
  macroStatuses,
  macros,
  roleStatuses,
  roles,
  workspaces
}: DashboardSummaryInput): DashboardSummary {
  const roleIds = new Set(roles.map((role) => role.id));
  const macroIds = new Set(macros.map((macro) => macro.id));
  const runningRoleIds = new Set(
    roleStatuses.filter((status) => roleIds.has(status.roleId)).map((status) => status.roleId)
  );
  const runningMacroIds = new Set(
    macroStatuses
      .filter(
        (status) => isMacroRunActive(status) && roleIds.has(status.roleId) && macroIds.has(status.macroId)
      )
      .map((status) => status.macroId)
  );

  return {
    runningMacros: runningMacroIds.size,
    runningRoles: runningRoleIds.size,
    totalMacros: macros.length,
    totalRoles: roles.length,
    workspaceCount: workspaces.length
  };
}

export function getDashboardRoleItems({
  busyRoleIds,
  roles,
  statusByRole
}: {
  busyRoleIds: ReadonlySet<string>;
  roles: Role[];
  statusByRole: Map<string, RoleStatus>;
}): DashboardRoleItem[] {
  return roles
    .map((role) => {
      const status = statusByRole.get(role.id);
      return {
        action: createRoleActionState({ busyRoleIds, role, status }),
        role,
        status
      };
    })
    .sort(compareRoleItems);
}

function createWorkspaceActionState({
  hasContent,
  busyWorkspaceIds,
  workspaceId
}: {
  hasContent: boolean;
  busyWorkspaceIds: ReadonlySet<string>;
  workspaceId: string;
}): DashboardWorkspaceActionState {
  const isBusy = busyWorkspaceIds.has(workspaceId);

  return {
    disabled: isBusy || !hasContent,
    isBusy
  };
}

export function getDashboardWorkspaceItems({
  busyWorkspaceIds,
  openWorkspaceIds,
  workspaces
}: {
  busyWorkspaceIds: ReadonlySet<string>;
  openWorkspaceIds: ReadonlySet<string>;
  workspaces: LaunchWorkspace[];
}): DashboardWorkspaceItem[] {
  return workspaces
    .map((workspace) => {
      const content = projectWorkspaceContent(workspace.slots);
      const isRunning = openWorkspaceIds.has(workspace.id);

      return {
        action: createWorkspaceActionState({
          hasContent: content.hasContent,
          busyWorkspaceIds,
          workspaceId: workspace.id
        }),
        content,
        isRunning,
        workspace
      };
    })
    .sort((left, right) => compareIsoDesc(left.workspace.updatedAt, right.workspace.updatedAt));
}

function createMacroActionState({
  busyMacroIds,
  busyRunKeys,
  macro,
  macroStatusByRun,
  hasUnassignedDependency,
  roleIds,
  runtimeInputAvailable,
  statusByRole
}: {
  busyMacroIds: ReadonlySet<string>;
  busyRunKeys: ReadonlySet<string>;
  macro: Macro;
  macroStatusByRun: Map<string, MacroRunStatus>;
  hasUnassignedDependency: boolean;
  roleIds: Set<string>;
  runtimeInputAvailable: boolean;
  statusByRole: Map<string, RoleStatus>;
}): DashboardMacroActionState {
  const executionRoleIds = macro.executionMode === "source_role" ? [...roleIds].filter((id) => allowsMacroSource(macro, id)) : macro.roleIds;
  const assignedRunStatuses = executionRoleIds
    .map((roleId) => macroStatusByRun.get(createMacroRunKey(roleId, macro.id)))
    .filter((status): status is MacroRunStatus => Boolean(status));
  const isRunning = assignedRunStatuses.some(isMacroRunActive);
  const isStopping = assignedRunStatuses.some((status) => status.state === "stopping");
  const hasRoles = macro.executionMode === "source_role" || macro.roleIds.length > 0;
  const hasRunningBrowser = executionRoleIds.some(
    (roleId) => roleIds.has(roleId) && statusByRole.get(roleId)?.state === "running"
  );
  const hasRunnableRole = executionRoleIds.some(
    (roleId) =>
      roleIds.has(roleId) &&
      statusByRole.get(roleId)?.state === "running" &&
      statusByRole.get(roleId)?.automationState === "ready" &&
      statusByRole.get(roleId)?.pageHealth !== "unresponsive"
  );
  const runningAutomationStates = executionRoleIds
    .filter((roleId) => roleIds.has(roleId) && statusByRole.get(roleId)?.state === "running")
    .map((roleId) => statusByRole.get(roleId)?.automationState);
  const requiresRoleRestart = runningAutomationStates.length > 0 &&
    runningAutomationStates.every((state) => state === "unavailable");
  const isBusy = busyRunKeys.has(macro.id) || busyMacroIds.has(macro.id) || isStopping;
  const disabledReason = !isRunning && !hasRoles
    ? "noRoles"
    : !isRunning && hasUnassignedDependency
      ? "unassignedDependency"
    : !macro.enabled && !isRunning
      ? "macroDisabled"
    : !runtimeInputAvailable && !isRunning
      ? "runtimeNotActive"
    : !hasRunningBrowser && !isRunning
      ? "rolesNotRunning"
      : !hasRunnableRole && !isRunning
        ? requiresRoleRestart ? "roleRestartRequired" : "automationUnavailable"
        : undefined;

  return {
    disabled: isBusy || Boolean(disabledReason),
    disabledReason,
    isBusy,
    isRunning,
    kind: isRunning || isStopping ? "stop" : "start"
  };
}

export function getDashboardMacroItems({
  busyMacroIds,
  busyRunKeys,
  macroStatusByRun,
  macros,
  roles,
  runtimeInputAvailable = true,
  statusByRole
}: {
  busyMacroIds: ReadonlySet<string>;
  busyRunKeys: ReadonlySet<string>;
  macroStatusByRun: Map<string, MacroRunStatus>;
  macros: Macro[];
  roles: Role[];
  runtimeInputAvailable?: boolean;
  statusByRole: Map<string, RoleStatus>;
}): DashboardMacroItem[] {
  const roleIds = new Set(roles.map((role) => role.id));
  const unassignedWorkflowMacroIds = findMacroIdsWithUnassignedDependency(macros);

  return macros
    .map((macro) => {
      const runningCount = (macro.executionMode === "source_role" ? [...roleIds] : macro.roleIds).filter(
        (roleId) => isMacroRunActive(macroStatusByRun.get(createMacroRunKey(roleId, macro.id)))
      ).length;

      return {
        action: createMacroActionState({
          busyMacroIds,
          busyRunKeys,
          macro,
          macroStatusByRun,
          hasUnassignedDependency: unassignedWorkflowMacroIds.has(macro.id),
          roleIds,
          runtimeInputAvailable,
          statusByRole
        }),
        assignedCount: macro.roleIds.length,
        macro,
        runningCount
      };
    })
    .sort(compareMacroItems);
}

function createRoleActionState({
  busyRoleIds,
  role,
  status
}: {
  busyRoleIds: ReadonlySet<string>;
  role: Role;
  status?: RoleStatus;
}): DashboardRoleActionState {
  const isStatusBusy = status?.state === "launching" || status?.state === "stopping";
  const isBusy = busyRoleIds.has(role.id) || isStatusBusy;
  return {
    disabled: isBusy,
    isBusy
  };
}

function compareRoleItems(left: DashboardRoleItem, right: DashboardRoleItem): number {
  const rankDelta = getRoleSortRank(left) - getRoleSortRank(right);
  return rankDelta || compareIsoDesc(left.role.updatedAt, right.role.updatedAt);
}

function compareMacroItems(left: DashboardMacroItem, right: DashboardMacroItem): number {
  if (left.action.isRunning !== right.action.isRunning) {
    return left.action.isRunning ? -1 : 1;
  }

  if (left.action.disabled !== right.action.disabled) {
    return left.action.disabled ? 1 : -1;
  }

  return compareIsoDesc(left.macro.updatedAt, right.macro.updatedAt);
}

function getRoleSortRank(item: DashboardRoleItem): number {
  if (item.status?.state === "running") {
    return 0;
  }

  if (item.status?.state === "launching") {
    return 1;
  }

  if (item.status?.state === "stopping") {
    return 2;
  }

  return 3;
}

function createMacroRunKey(roleId: string, macroId: string): string {
  return `${roleId}:${macroId}`;
}

function compareIsoDesc(left: string, right: string): number {
  return right.localeCompare(left);
}
