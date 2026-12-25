import type { Macro } from "./types";

type MacroDependencyNode = Pick<Macro, "id" | "steps">;

type MacroAssignmentNode = Pick<Macro, "id" | "roleIds" | "steps" | "executionMode">;

function getMacroDependencyIds(macro: Pick<Macro, "steps">): string[] {
  return macro.steps.flatMap((step) => step.type === "macro" ? [step.macroId] : []);
}

/** The macros a run really calls: a step that is off is skipped, as in Core. */
export function getEnabledMacroDependencyIds(macro: Pick<Macro, "steps">): string[] {
  return macro.steps.flatMap((step) => step.type === "macro" && !step.disabled ? [step.macroId] : []);
}

/**
 * Returns `targetMacroId` and the ids of every macro that calls it, directly or
 * not. Steps that are off count: turning one on again must not form a cycle.
 */
export function findMacroIdsDependingOn(
  macros: readonly MacroDependencyNode[],
  targetMacroId: string
): Set<string> {
  return collectCallers(createCallersById(macros, getMacroDependencyIds), [targetMacroId]);
}

export function findUnassignedMacroDependency<T extends MacroAssignmentNode>(
  macros: T[],
  sourceMacroId: string
): T | undefined {
  const macroById = new Map(macros.map((macro) => [macro.id, macro]));
  const pending = [sourceMacroId];
  const visited = new Set<string>();

  while (pending.length > 0) {
    const macroId = pending.pop()!;
    if (visited.has(macroId)) continue;
    visited.add(macroId);

    const macro = macroById.get(macroId);
    if (!macro) continue;
    if (macro.executionMode !== "source_role" && macro.roleIds.length === 0) return macro;

    pending.push(...getEnabledMacroDependencyIds(macro));
  }

  return undefined;
}

/**
 * Returns the ids of every macro for which `findUnassignedMacroDependency`
 * would find an unassigned macro (itself or any transitively called macro).
 * Lists call this once instead of running that search per macro, which made
 * rendering quadratic in the macro count: this walks the reversed call graph
 * from the unassigned macros, visiting each macro and call edge once.
 */
export function findMacroIdsWithUnassignedDependency(
  macros: readonly MacroAssignmentNode[]
): Set<string> {
  // Match findUnassignedMacroDependency: a duplicate id resolves to the last macro.
  const macroById = new Map(macros.map((macro) => [macro.id, macro]));
  const unassignedIds = [...macroById.values()]
    .filter((macro) => macro.executionMode !== "source_role" && macro.roleIds.length === 0)
    .map((macro) => macro.id);
  return collectCallers(
    createCallersById([...macroById.values()], getEnabledMacroDependencyIds),
    unassignedIds
  );
}

function createCallersById(
  macros: readonly MacroDependencyNode[],
  getDependencyIds: (macro: MacroDependencyNode) => string[]
): Map<string, string[]> {
  const callersById = new Map<string, string[]>();
  for (const macro of macros) {
    for (const dependencyId of getDependencyIds(macro)) {
      const callers = callersById.get(dependencyId);
      if (callers) callers.push(macro.id);
      else callersById.set(dependencyId, [macro.id]);
    }
  }
  return callersById;
}

function collectCallers(callersById: ReadonlyMap<string, string[]>, macroIds: string[]): Set<string> {
  const affected = new Set(macroIds);
  const pending = [...macroIds];
  while (pending.length > 0) {
    for (const callerId of callersById.get(pending.pop()!) ?? []) {
      if (affected.has(callerId)) continue;
      affected.add(callerId);
      pending.push(callerId);
    }
  }
  return affected;
}
