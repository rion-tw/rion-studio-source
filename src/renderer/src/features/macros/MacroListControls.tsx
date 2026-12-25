import { allowsMacroSource } from "../../../../shared/macroExecution";
// Focused implementation extracted from MacrosRoute.tsx.
import { ArrowDown, ArrowUp, CircleAlert, Copy, Loader2, MoreHorizontal, Pause, Pencil, Play, Share2, ToggleLeft, ToggleRight, Trash2 } from "lucide-react";

import type { JSX } from "react";

import { RoleRunDot } from "../../components/RoleRunDot";

import { Badge } from "../../components/ui/badge";

import { Button } from "../../components/ui/button";

import { ContextMenuContent } from "../../components/ui/context-menu";

import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";

import { translateErrorMessage, type Translator } from "../../i18n";

import { cn } from "../../lib/utils";

import type { Macro, MacroRunStatus, Role, RoleStatus } from "../../../../shared/types";

import { contextMenuParts, dropdownMenuParts, type MenuAction, MenuActionItems } from "../game-windows/menuParts";

import { type MacroListSortKey, type MacroListSortState } from "./macroListUtils";

import { createMacroRunKey, isMacroRunActive } from "./macroUtils";

interface MacroSortHeaderProps {
  className?: string;
  label: string;
  onSort: (key: MacroListSortKey) => void;
  sort: MacroListSortState;
  sortKey: MacroListSortKey;
  t: Translator;
}

export function MacroFailureMessage({
  macro,
  macroStatusByRun,
  roleById,
  t
}: {
  macro: Macro;
  macroStatusByRun: Map<string, MacroRunStatus>;
  roleById: Map<string, Role>;
  t: Translator;
}): JSX.Element | null {
  const failed = [...macroStatusByRun.values()].find((status) => status.macroId === macro.id && status.state === "failed");
  if (!failed) return null;
  const roleName = roleById.get(failed.roleId)?.name ?? failed.roleId;
  const message = failed.error ? translateErrorMessage(failed.error, t) : t("macros.status.failed");

  return (
    <span
      className="mt-0.5 flex max-w-full items-center gap-1 text-caption text-destructive"
      title={`${roleName}: ${message}`}
    >
      <CircleAlert aria-hidden="true" className="shrink-0" size={12} />
      <span className="truncate">{t("macros.status.failed")}: {message}</span>
    </span>
  );
}

export function MacroSortHeader({ className, label, onSort, sort, sortKey, t }: MacroSortHeaderProps): JSX.Element {
  const isActive = sort.key === sortKey;
  const DirectionIcon = sort.direction === "asc" ? ArrowUp : ArrowDown;
  const directionLabel = t(sort.direction === "asc" ? "macros.sortAscending" : "macros.sortDescending");

  return (
    <th
      className={cn("px-3 py-1", className)}
      aria-sort={isActive ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        className="-mx-1 inline-flex h-[var(--control-height)] max-w-full items-center gap-1 rounded-sm px-1 text-left transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20"
        type="button"
        title={t("macros.sortBy").replace("{column}", label)}
        onClick={() => onSort(sortKey)}
      >
        <span className="min-w-0 truncate">{label}</span>
        {isActive ? (
          <>
            <DirectionIcon className="shrink-0" size={12} aria-hidden="true" />
            <span className="sr-only">{directionLabel}</span>
          </>
        ) : null}
      </button>
    </th>
  );
}

interface MacroRoleBadgeProps {
  macro: Macro;
  roleIds?: readonly string[];
  roleById: Map<string, Role>;
  statusByRole: Map<string, RoleStatus>;
  t: Translator;
}

const MAX_VISIBLE_MACRO_ROLES = 4;

export function MacroRoleBadge({ macro, roleIds = macro.roleIds, roleById, statusByRole, t }: MacroRoleBadgeProps): JSX.Element {
  if (macro.executionMode === "source_role" && roleIds === macro.roleIds) return <span className="text-control text-muted-foreground">{t("macroForm.execution.sourceRole")}</span>;
  if (roleIds.length === 0) {
    return <span className="leading-5 text-muted-foreground">{t("macros.noRoles")}</span>;
  }

  const visibleRoleIds = roleIds.slice(0, MAX_VISIBLE_MACRO_ROLES);
  const remainingRoleCount = roleIds.length - visibleRoleIds.length;

  return (
    <div className="flex max-w-[260px] flex-wrap gap-1.5">
      {visibleRoleIds.map((roleId) => {
        const role = roleById.get(roleId);
        const browserStatus = statusByRole.get(roleId);
        const isBrowserRunning = browserStatus?.state === "running";

        return (
          <Badge key={roleId} variant="outline" className="max-w-[126px] justify-start gap-1.5">
            <RoleRunDot
              className={cn(!isBrowserRunning && "opacity-45")}
              isActive={isBrowserRunning}
              label={t(isBrowserRunning ? "role.statusDot.active" : "role.statusDot.inactive")}
            />
            <span className="min-w-0 truncate">{role?.name ?? t("macros.unknownRole")}</span>
          </Badge>
        );
      })}
      {remainingRoleCount > 0 ? (
        <Badge variant="outline">
          {t("macros.roles.more").replace("{count}", String(remainingRoleCount))}
        </Badge>
      ) : null}
    </div>
  );
}

type MacroRunDisabledReason =
  | "noRoles"
  | "unassignedDependency"
  | "macroDisabled"
  | "runtimeNotActive"
  | "rolesNotRunning"
  | "automationUnavailable"
  | "roleRestartRequired";

export interface MacroListRunActionState {
  canStart: boolean;
  canStop: boolean;
  disabled: boolean;
  disabledReason?: MacroRunDisabledReason;
  isBusy: boolean;
  isRunning: boolean;
  isStopping: boolean;
  kind: "start" | "stop";
}

export function createMacroListRunActionState({
  busyMacroIds,
  busyRunKeys,
  hasUnassignedDependency,
  macro,
  macroStatusByRun,
  runtimeInputAvailable = true,
  statusByRole
}: {
  busyMacroIds: ReadonlySet<string>;
  busyRunKeys: ReadonlySet<string>;
  hasUnassignedDependency: boolean;
  macro: Macro;
  macroStatusByRun: Map<string, MacroRunStatus>;
  runtimeInputAvailable?: boolean;
  statusByRole: Map<string, RoleStatus>;
}): MacroListRunActionState {
  const roleIds = macro.executionMode === "source_role" ? [...statusByRole.keys()].filter((id) => allowsMacroSource(macro, id)) : macro.roleIds;
  const assignedStatuses = roleIds
    .map((roleId) => macroStatusByRun.get(createMacroRunKey(roleId, macro.id)))
    .filter((status): status is MacroRunStatus => Boolean(status));
  const isRunning = assignedStatuses.some(isMacroRunActive);
  const isStopping = assignedStatuses.some((status) => status.state === "stopping");
  const hasRunningBrowser = roleIds.some(
    (roleId) => statusByRole.get(roleId)?.state === "running"
  );
  const hasRunnableRole = roleIds.some(
    (roleId) =>
      statusByRole.get(roleId)?.state === "running" &&
      statusByRole.get(roleId)?.automationState === "ready" &&
      statusByRole.get(roleId)?.pageHealth !== "unresponsive"
  );
  const runningAutomationStates = roleIds
    .filter((roleId) => statusByRole.get(roleId)?.state === "running")
    .map((roleId) => statusByRole.get(roleId)?.automationState);
  // Core reports "unavailable" only after input was disabled for the surface;
  // that clears on relaunch, while an absent state is still preparing.
  const requiresRoleRestart = runningAutomationStates.length > 0 &&
    runningAutomationStates.every((state) => state === "unavailable");
  const isBusy = busyMacroIds.has(macro.id) || busyRunKeys.has(macro.id) || isStopping;
  const disabledReason = !isRunning && macro.executionMode !== "source_role" && macro.roleIds.length === 0
    ? "noRoles"
    : !isRunning && hasUnassignedDependency
      ? "unassignedDependency"
      : !isRunning && !macro.enabled
        ? "macroDisabled"
        : !isRunning && !runtimeInputAvailable
          ? "runtimeNotActive"
        : !isRunning && !hasRunningBrowser
          ? "rolesNotRunning"
          : !isRunning && !hasRunnableRole
            ? requiresRoleRestart ? "roleRestartRequired" : "automationUnavailable"
            : undefined;
  const kind = isRunning || isStopping ? "stop" : "start";
  const disabled = isBusy || Boolean(disabledReason);

  return {
    canStart: kind === "start" && !disabled,
    canStop: kind === "stop" && !disabled,
    disabled,
    disabledReason,
    isBusy,
    isRunning,
    isStopping,
    kind
  };
}

export function MacroRunButton({
  macro,
  onStartMacro,
  onStopMacro,
  runState,
  t
}: {
  macro: Macro;
  onStartMacro: (macroId: string) => void;
  onStopMacro: (macroId: string) => void;
  runState: MacroListRunActionState;
  t: Translator;
}): JSX.Element {
  const runLabel = t(runState.kind === "stop" ? macro.executionMode === "source_role" ? "macros.stop" : "macros.stopShort" : "macros.startShort");
  const title = runState.disabledReason === "noRoles"
    ? t("macros.assignRoleFirst")
    : runState.disabledReason === "unassignedDependency"
      ? t("macros.assignCalledMacroRoleFirst")
      : runState.disabledReason === "macroDisabled"
        ? t("macros.disabledHint")
        : runState.disabledReason === "runtimeNotActive"
          ? t("macros.runtimeNotActive")
        : runState.disabledReason === "rolesNotRunning"
          ? t("macros.launchRoleFirst")
          : runState.disabledReason === "automationUnavailable"
            ? t("macros.automationUnavailable")
            : runState.disabledReason === "roleRestartRequired"
              ? t("macros.roleRestartRequired")
              : runLabel;

  function handleRun(): void {
    if (runState.disabled) {
      return;
    }
    if (runState.kind === "stop") {
      onStopMacro(macro.id);
    } else {
      onStartMacro(macro.id);
    }
  }

  return (
    <Button
      className={cn("h-5 w-5 shrink-0", runState.isRunning && "text-activity hover:text-activity")}
      type="button"
      variant="ghost"
      size="icon"
      title={title}
      aria-label={runLabel}
      onClick={handleRun}
      disabled={runState.disabled}
    >
      {runState.isBusy ? (
        <Loader2 className="spin" size={10} />
      ) : runState.isRunning ? (
        <Pause size={10} fill="currentColor" />
      ) : (
        <Play size={10} fill="currentColor" />
      )}
    </Button>
  );
}

interface MacroActionMenuProps {
  busyMacroIds: ReadonlySet<string>;
  isActive: boolean;
  macro: Macro;
  onCopy: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onSetEnabled?: (enabled: boolean) => void;
  onShare?: () => void;
  t: Translator;
}

export function MacroActionMenu(props: MacroActionMenuProps): JSX.Element {
  const { t } = props;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          className="h-5 w-5"
          type="button"
          variant="ghost"
          size="icon"
          title={t("macros.actions")}
          aria-label={t("macros.actions")}
        >
          <MoreHorizontal size={10} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <MenuActionItems actions={createMacroActions(props)} parts={dropdownMenuParts} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function MacroContextMenuContent(props: MacroActionMenuProps): JSX.Element {
  return (
    <ContextMenuContent>
      <MenuActionItems actions={createMacroActions(props)} parts={contextMenuParts} />
    </ContextMenuContent>
  );
}

function createMacroActions({
  busyMacroIds,
  isActive,
  macro,
  onCopy,
  onDelete,
  onEdit,
  onSetEnabled,
  onShare,
  t
}: MacroActionMenuProps): MenuAction[] {
  const isMutationBusy = busyMacroIds.has(macro.id);
  return [
    { Icon: Pencil, id: "edit", isDisabled: isActive, label: t("macros.edit"), onSelect: onEdit },
    { Icon: Copy, id: "copy", isDisabled: isMutationBusy, label: t("macros.copy"), onSelect: onCopy },
    ...(onShare
      ? [{ Icon: Share2, id: "share" as const, isDisabled: false, label: t("macroShare.action"), onSelect: onShare }]
      : []),
    ...(onSetEnabled
      ? [{
          Icon: macro.enabled ? ToggleLeft : ToggleRight,
          id: "setEnabled",
          isDisabled: isMutationBusy,
          label: t(macro.enabled ? "macros.disable" : "macros.enable"),
          onSelect: () => onSetEnabled(!macro.enabled)
        }]
      : []),
    {
      Icon: isMutationBusy ? Loader2 : Trash2,
      id: "delete",
      isDestructive: true,
      isDisabled: isMutationBusy,
      label: t("macros.delete"),
      isLoading: isMutationBusy,
      onSelect: onDelete
    }
  ];
}
