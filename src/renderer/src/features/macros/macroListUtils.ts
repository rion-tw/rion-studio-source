import { allowsMacroSource } from "../../../../shared/macroExecution";
import { hasTag } from "../../../../shared/tags";
import type { Macro, Role } from "../../../../shared/types";
import type { Translator } from "../../i18n";
import {
  formatMacroActivationMode,
  formatMacroRepeat,
  formatMacroShortcut,
  formatMacroShortcutSourceScope,
  summarizeMacroSteps
} from "./macroUtils";

export type MacroListSortKey = "name" | "roles" | "shortcut" | "activation" | "repeat" | "steps";
export type MacroListSortDirection = "asc" | "desc";
export type MacroListViewMode = "grouped" | "flat";

export interface MacroListSortState {
  direction: MacroListSortDirection;
  key: MacroListSortKey;
}

export interface MacroListGroup {
  key: string;
  macros: Macro[];
  roleIds: string[];
}

export const DEFAULT_MACRO_LIST_SORT: MacroListSortState = {
  direction: "asc",
  key: "name"
};

interface GetMacroListItemsOptions {
  macros: Macro[];
  query: string;
  roleFilterId: string;
  roles: Role[];
  sort: MacroListSortState;
  t: Translator;
  tagFilter?: string;
}

interface SortableMacro {
  index: number;
  macro: Macro;
  roleIndex: number;
  roleNames: string;
  sortText: string;
}

const textCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Groups the items `getMacroListItems` returned, keeping their order inside each group. */
export function getMacroListGroups(items: readonly Macro[], roles: Role[]): MacroListGroup[] {
  const roleById = new Map(roles.map((role) => [role.id, role]));
  const roleIndexById = createRoleIndex(roles);
  const groupsByKey = new Map<string, MacroListGroup>();

  for (const macro of items) {
    const roleIds = getCanonicalMacroRoleIds(macro.roleIds, roleIndexById);
    const key = macro.executionMode === "source_role" ? "source_role" : createMacroListGroupKey(roleIds);
    const group = groupsByKey.get(key);

    if (group) {
      group.macros.push(macro);
    } else {
      groupsByKey.set(key, { key, macros: [macro], roleIds });
    }
  }

  return [...groupsByKey.values()].sort((a, b) =>
    compareMacroListGroups(a, b, roleIndexById, roleById)
  );
}

function createRoleIndex(roles: Role[]): Map<string, number> {
  return new Map(roles.map((role, index) => [role.id, index]));
}

function getCanonicalMacroRoleIds(
  roleIds: readonly string[],
  roleIndexById: ReadonlyMap<string, number>
): string[] {
  return [...new Set(roleIds)].sort((a, b) => {
    const aIndex = roleIndexById.get(a) ?? Number.MAX_SAFE_INTEGER;
    const bIndex = roleIndexById.get(b) ?? Number.MAX_SAFE_INTEGER;
    return aIndex - bIndex || compareText(a, b);
  });
}

function createMacroListGroupKey(roleIds: readonly string[]): string {
  return roleIds.length === 0 ? "unassigned" : `roles:${JSON.stringify(roleIds)}`;
}

export function getMacroListItems({
  macros,
  query,
  roleFilterId,
  roles,
  sort,
  t,
  tagFilter = ""
}: GetMacroListItemsOptions): Macro[] {
  const roleById = new Map(roles.map((role) => [role.id, role]));
  const roleIndexById = createRoleIndex(roles);
  const macroNameById = new Map(macros.map((macro) => [macro.id, macro.name]));
  const normalizedQuery = query.trim().toLowerCase();

  return macros
    .filter((macro) => {
      if (roleFilterId && !(macro.executionMode === "source_role" ? allowsMacroSource(macro, roleFilterId) : macro.roleIds.includes(roleFilterId))) {
        return false;
      }

      if (tagFilter && !hasTag(macro, tagFilter)) return false;

      if (!normalizedQuery) {
        return true;
      }

      const roleNames = macro.executionMode === "source_role" ? [t("macroForm.execution.sourceRole")] : macro.roleIds.length > 0
        ? macro.roleIds.map((roleId) => roleById.get(roleId)?.name ?? t("macros.unknownRole"))
        : [t("macros.noRoles")];
      const shortcutSourceRoleNames = macro.shortcutSourceScope.type === "selected_roles"
        ? macro.shortcutSourceScope.roleIds.map(
            (roleId) => roleById.get(roleId)?.name ?? t("macros.unknownRole")
          )
        : [];

      return [
        macro.name,
        ...macro.tags ?? [],
        ...roleNames,
        ...shortcutSourceRoleNames,
        formatMacroShortcut(macro.trigger, t),
        formatMacroActivationMode(macro.activationMode, t),
        formatMacroRepeat(macro.repeat, t),
        summarizeMacroSteps(macro.steps, t, macroNameById)
      ]
        .join(" ")
        .toLowerCase()
        .includes(normalizedQuery);
    })
    .map((macro, index): SortableMacro => ({
      index,
      macro,
      roleIndex: Math.min(...macro.roleIds.map((roleId) => roleIndexById.get(roleId) ?? Infinity)),
      roleNames: macro.roleIds.map((roleId) => roleById.get(roleId)?.name ?? roleId).join(" "),
      sortText: getMacroSortText(macro, sort.key, roleById, macroNameById, t)
    }))
    .sort((a, b) => compareMacroListItems(a, b, sort))
    .map(({ macro }) => macro);
}

function compareMacroListItems(a: SortableMacro, b: SortableMacro, sort: MacroListSortState): number {
  const primary = sort.key === "roles" ? compareMacroRoles(a, b) : compareText(a.sortText, b.sortText);
  if (primary !== 0) {
    return sort.direction === "asc" ? primary : -primary;
  }

  return (
    compareMacroRoles(a, b) ||
    compareText(a.macro.name, b.macro.name) ||
    a.macro.createdAt.localeCompare(b.macro.createdAt) ||
    a.index - b.index
  );
}

function getMacroSortText(
  macro: Macro,
  sortKey: MacroListSortKey,
  roleById: ReadonlyMap<string, Role>,
  macroNameById: ReadonlyMap<string, string>,
  t: Translator
): string {
  switch (sortKey) {
    case "name":
      return macro.name;
    case "roles":
      return "";
    case "shortcut":
      return `${formatMacroShortcut(macro.trigger, t)} ${formatMacroShortcutSourceScope(macro, roleById, t)}`;
    case "activation":
      return formatMacroActivationMode(macro.activationMode, t);
    case "repeat":
      return formatMacroRepeat(macro.repeat, t);
    case "steps":
      return summarizeMacroSteps(macro.steps, t, macroNameById);
  }
}

function compareMacroRoles(a: SortableMacro, b: SortableMacro): number {
  // Macros without a known role share Infinity, whose difference is NaN.
  return a.roleIndex === b.roleIndex ? compareText(a.roleNames, b.roleNames) : a.roleIndex - b.roleIndex;
}

function compareMacroListGroups(
  a: MacroListGroup,
  b: MacroListGroup,
  roleIndexById: ReadonlyMap<string, number>,
  roleById: ReadonlyMap<string, Role>
): number {
  if (a.roleIds.length === 0 || b.roleIds.length === 0) {
    return a.roleIds.length === 0 ? (b.roleIds.length === 0 ? 0 : 1) : -1;
  }

  const aFirstIndex = roleIndexById.get(a.roleIds[0]) ?? Number.MAX_SAFE_INTEGER;
  const bFirstIndex = roleIndexById.get(b.roleIds[0]) ?? Number.MAX_SAFE_INTEGER;
  const aNames = a.roleIds.map((roleId) => roleById.get(roleId)?.name ?? roleId).join("\u0000");
  const bNames = b.roleIds.map((roleId) => roleById.get(roleId)?.name ?? roleId).join("\u0000");

  return aFirstIndex - bFirstIndex || compareText(aNames, bNames) || a.roleIds.length - b.roleIds.length;
}

function compareText(a: string, b: string): number {
  return textCollator.compare(a, b);
}
