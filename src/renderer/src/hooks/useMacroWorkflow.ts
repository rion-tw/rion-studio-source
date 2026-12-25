import { sourceRoleDependencies } from "../../../shared/macroExecution";
import { useCallback, useRef, useState } from "react";

import { createCopyName } from "../app/copyName";
import { formatBulkDeleteResult } from "../app/bulkDelete";
import type { NotifyUser } from "../app/notice";
import type { MacroFormState } from "../app/types";
import { useConfirmation } from "../components/confirmation";
import type { Translator } from "../i18n";
import type { Macro, MacroRunStatus, Role, RoleStatus } from "../../../shared/types";
import {
  DEFAULT_MACRO_LIST_SORT,
  getMacroListItems,
  type MacroListSortState,
  type MacroListViewMode
} from "../features/macros/macroListUtils";
import { getMacroPartialStartCounts } from "../features/macros/macroUtils";
import { useBusyIds } from "./useBusyIds";

import { useMacroSourcePicker } from "../features/macros/useMacroSourcePicker";
import { sharedMacroCreateInput, type SharedMacroBundle } from "../features/macros/macroShare";
import { createMacroInput, useMacroTrial } from "../features/macros/useMacroTrial";

const NO_MACRO_STATUSES: readonly MacroRunStatus[] = [];

interface UseMacroWorkflowOptions {
  roles?: Role[];
  statusByRole?: ReadonlyMap<string, RoleStatus>;
  beginErrorOperation: () => (error: unknown) => void;
  macros: Macro[];
  runtimeInputAvailable?: boolean;
  macroStatuses?: readonly MacroRunStatus[];
  setNotice?: NotifyUser;
  t: Translator;
}

export function useMacroWorkflow({
  beginErrorOperation,
  roles = [],
  statusByRole = new Map(),
  macros,
  macroStatuses = NO_MACRO_STATUSES,
  runtimeInputAvailable = true,
  setNotice,
  t
}: UseMacroWorkflowOptions) {
  const confirm = useConfirmation();
  const sourcePicker = useMacroSourcePicker(macros, roles, statusByRole, t);
  const [isSavingMacro, setIsSavingMacro] = useState(false);
  const { beginBusy, beginBusyMany, busyIds: busyMacroIds } = useBusyIds();
  const busyRunKeys = busyMacroIds;
  const [query, setQuery] = useState("");
  const [roleFilterId, setRoleFilterId] = useState("");
  const [sort, setSort] = useState<MacroListSortState>(DEFAULT_MACRO_LIST_SORT);
  const [viewMode, setViewMode] = useState<MacroListViewMode>("grouped");
  const [collapsedGroupKeys, setCollapsedGroupKeys] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [focusedMacroId, setFocusedMacroId] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState("");
  const [isStoppingAll, setIsStoppingAll] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const isStoppingAllRef = useRef(false);
  const isImportingRef = useRef(false);
  const trial = useMacroTrial({
    beginErrorOperation,
    macroStatuses,
    macros,
    pickSources: sourcePicker.pick,
    t
  });
  const isSavingMacroRef = useRef(false);
  const listScrollTopRef = useRef(0);

  const openListForRole = useCallback((roleId: string): void => {
    setQuery("");
    setTagFilter("");
    setRoleFilterId(roleId);
    listScrollTopRef.current = 0;
  }, []);

  const openListForMacro = useCallback((macroId: string): void => {
    setQuery("");
    setTagFilter("");
    setRoleFilterId("");
    setCollapsedGroupKeys(new Set());
    setFocusedMacroId(macroId);
    listScrollTopRef.current = 0;
  }, []);

  const toggleMacroGroup = useCallback((groupKey: string): void => {
    setCollapsedGroupKeys((current) => {
      const next = new Set(current);
      if (next.has(groupKey)) {
        next.delete(groupKey);
      } else {
        next.add(groupKey);
      }
      return next;
    });
  }, []);

  async function saveMacro(form: MacroFormState): Promise<Macro | undefined> {
    if (isSavingMacroRef.current) {
      return undefined;
    }

    isSavingMacroRef.current = true;
    setIsSavingMacro(true);
    const reportError = beginErrorOperation();

    try {
      const input = createMacroInput(form);
      const savedMacro = form.id
        ? await window.rionStudio.updateMacro(form.id, input)
        : await window.rionStudio.createMacro(input);

      return savedMacro;
    } catch (submitError) {
      reportError(submitError);
      return undefined;
    } finally {
      isSavingMacroRef.current = false;
      setIsSavingMacro(false);
    }
  }

  async function handleDeleteMacros(selectedMacros: Macro[]): Promise<boolean> {
    if (selectedMacros.length === 0) {
      return false;
    }
    const isSingle = selectedMacros.length === 1;
    const confirmed = await confirm({
      title: isSingle
        ? t("confirm.deleteMacro.title").replace("{name}", () => selectedMacros[0].name)
        : t("bulkDelete.macros.title").replace("{count}", String(selectedMacros.length)),
      description: isSingle ? t("confirm.deleteMacro.description") : t("bulkDelete.macros.description"),
      cancelLabel: t("confirm.cancel"),
      confirmLabel: t("confirm.delete"),
      tone: "destructive"
    });

    if (!confirmed) {
      return false;
    }

    const ids = selectedMacros.map((macro) => macro.id);
    const finishBusy = beginBusyMany(ids);
    if (!finishBusy) {
      // A batch is all-or-nothing, so a single still-settling item silently
      // cancels the whole action -- indistinguishable from a dead button.
      setNotice?.(t("operations.busyRetry"));
      return false;
    }

    const reportError = beginErrorOperation();
    setNotice?.(null);

    try {
      const result = await window.rionStudio.deleteMacros({ ids });
      setNotice?.(formatBulkDeleteResult(result, t), { canUndo: result.deletedIds.length > 0 });
      return true;
    } catch (deleteError) {
      reportError(deleteError);
      return false;
    } finally {
      finishBusy();
    }
  }

  async function handleDeleteMacro(macro: Macro): Promise<void> {
    await handleDeleteMacros([macro]);
  }

  async function handleCopyMacro(macro: Macro): Promise<void> {
    const finishBusy = beginBusy(macro.id);
    if (!finishBusy) {
      return;
    }

    const reportError = beginErrorOperation();

    try {
      const copy = await window.rionStudio.createMacro({
        executionMode: macro.executionMode,
        enabled: macro.enabled,
        activationMode: "press",
        name: createCopyName(macro.name, macros.map((item) => item.name), t("copyName.suffix")),
        roleIds: [...macro.roleIds],
        shortcutSourceScope: macro.executionMode === "source_role" ? structuredClone(macro.shortcutSourceScope) : { type: "all_execution_roles" },
        repeat: macro.repeat.type === "loop" ? { ...macro.repeat } : { type: "once" },
        steps: macro.steps.map((step) => ({
          ...step,
          ...(step.type === "key" && step.modifiers ? { modifiers: [...step.modifiers] } : {})
        })),
        ...(macro.tags ? { tags: [...macro.tags] } : {}),
        trigger: null
      });
      // Keep the user's role filter and sort: the copy has the same roles. A
      // search on the dropped shortcut or Hold mode would hide it, so clear only
      // a search the copy no longer matches.
      // Match against the full catalogue so the copy's Call steps resolve to
      // their target names, exactly as the list itself will render them.
      const catalogue = [...macros.filter((item) => item.id !== copy.id), copy];
      if (
        query.trim() &&
        !getMacroListItems({ macros: catalogue, query, roleFilterId: "", roles, sort, t })
          .some((item) => item.id === copy.id)
      ) {
        // A search typed while the copy was being created is not this one.
        setQuery((current) => current === query ? "" : current);
      }
    } catch (copyError) {
      reportError(copyError);
    } finally {
      finishBusy();
    }
  }

  async function handleStartMacros(selectedMacros: Macro[]): Promise<boolean> {
    const targets = uniqueMacros(selectedMacros);
    if (targets.length === 0) {
      return false;
    }
    if (!runtimeInputAvailable) {
      const reportError = beginErrorOperation();
      reportError({
        code: "MACRO_RUNTIME_NOT_ACTIVE",
        message: t("macros.runtimeNotActive")
      });
      return false;
    }

    const sources = targets.some((macro) => sourceRoleDependencies(macros, macro.id).length > 0) ? await sourcePicker.pick(targets) : {};
    if (!sources) return false;

    const finishBusy = beginBusyMany(targets.map((macro) => macro.id));
    if (!finishBusy) {
      // A batch is all-or-nothing, so a single still-settling item silently
      // cancels the whole action -- indistinguishable from a dead button.
      setNotice?.(t("operations.busyRetry"));
      return false;
    }

    const reportError = beginErrorOperation();
    setNotice?.(null);

    try {
      const results = await Promise.allSettled(
        targets.map((macro) => sources[macro.id] ? window.rionStudio.startMacro(macro.id, sources[macro.id]) : window.rionStudio.startMacro(macro.id))
      );
      const successful = results.flatMap((result, index) =>
        result.status === "fulfilled"
          ? [{ macro: targets[index], statuses: result.value }]
          : []
      );
      const partialStart = successful.reduce(
        (total, { macro, statuses }) => {
          const partial = getMacroPartialStartCounts(macro, statuses);
          return partial
            ? {
                skippedCount: total.skippedCount + partial.skippedCount,
                startedCount: total.startedCount + partial.startedCount
              }
            : total;
        },
        { skippedCount: 0, startedCount: 0 }
      );
      const partialNotice = partialStart.skippedCount > 0
        ? t("macros.partialStartNotice")
          .replace("{started}", String(partialStart.startedCount))
          .replace("{skipped}", String(partialStart.skippedCount))
        : null;
      if (partialNotice) setNotice?.(partialNotice);

      // A bulk failure summary must not erase which roles were skipped.
      reportMacroOperationFailures(successful.length, results, reportError, setNotice && ((message) =>
        setNotice(partialNotice && message ? `${partialNotice} ${message}` : message)), t);
      return successful.length > 0;
    } finally {
      finishBusy();
    }
  }

  async function handleStartMacro(macroId: string): Promise<boolean> {
    const macro = macros.find((candidate) => candidate.id === macroId);
    if (macro) {
      return handleStartMacros([macro]);
    }
    return false;
  }

  async function handleSetMacrosEnabled(selectedMacros: Macro[], enabled: boolean): Promise<void> {
    const targets = uniqueMacros(selectedMacros).filter((macro) => macro.enabled !== enabled);
    if (targets.length === 0) {
      return;
    }

    const finishBusy = beginBusyMany(targets.map((macro) => macro.id));
    if (!finishBusy) {
      setNotice?.(t("operations.busyRetry"));
      return;
    }
    const reportError = beginErrorOperation();
    setNotice?.(null);

    try {
      const results = await Promise.allSettled(
        targets.map((macro) => window.rionStudio.updateMacro(macro.id, { enabled }))
      );
      const updatedMacros = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : []
      );
      reportMacroOperationFailures(updatedMacros.length, results, reportError, setNotice, t);
    } finally {
      finishBusy();
    }
  }

  async function handleSetMacroEnabled(macro: Macro, enabled: boolean): Promise<void> {
    await handleSetMacrosEnabled([macro], enabled);
  }

  async function handleStopMacros(selectedMacros: Macro[]): Promise<void> {
    const targets = uniqueMacros(selectedMacros);
    if (targets.length === 0) {
      return;
    }

    const finishBusy = beginBusyMany(targets.map((macro) => macro.id));
    if (!finishBusy) {
      setNotice?.(t("operations.busyRetry"));
      return;
    }

    const reportError = beginErrorOperation();
    setNotice?.(null);

    try {
      const results = await Promise.allSettled(
        targets.map((macro) => window.rionStudio.stopMacro(macro.id))
      );
      const stoppedIds = new Set(results.flatMap((result, index) =>
        result.status === "fulfilled" ? [targets[index].id] : []
      ));

      reportMacroOperationFailures(stoppedIds.size, results, reportError, setNotice, t);
    } finally {
      finishBusy();
    }
  }

  async function handleStopMacro(macroId: string): Promise<void> {
    const macro = macros.find((candidate) => candidate.id === macroId);
    if (macro) {
      await handleStopMacros([macro]);
    }
  }

  async function handleStopAllMacros(): Promise<void> {
    if (isStoppingAllRef.current) return;
    isStoppingAllRef.current = true;
    setIsStoppingAll(true);
    const reportError = beginErrorOperation();
    setNotice?.(null);
    try {
      await window.rionStudio.stopAllMacros();
      setNotice?.(t("macros.stopAllDone"));
    } catch (stopError) {
      reportError(stopError);
    } finally {
      isStoppingAllRef.current = false;
      setIsStoppingAll(false);
    }
  }

  /** Creates called Macros first; a failure removes what this import added. */
  async function handleImportSharedMacros(bundle: SharedMacroBundle): Promise<boolean> {
    if (isImportingRef.current) return false;
    isImportingRef.current = true;
    setIsImporting(true);
    const reportError = beginErrorOperation();
    setNotice?.(null);
    const created: Macro[] = [];
    try {
      for (const shared of bundle.macros) {
        const names = [...macros, ...created].map((macro) => macro.name);
        const isTaken = names.some((name) => name.trim().toLocaleLowerCase() ===
          shared.name.trim().toLocaleLowerCase());
        created.push(await window.rionStudio.createMacro(sharedMacroCreateInput(shared, {
          ids: created.map((macro) => macro.id),
          name: isTaken ? createCopyName(shared.name, names, t("copyName.suffix")) : shared.name,
          roleIds: roleFilterId ? [roleFilterId] : []
        })));
      }
      const root = created[created.length - 1];
      setNotice?.(t("macroShare.import.done").replace("{name}", () => root.name));
      openListForMacro(root.id);
      return true;
    } catch (importError) {
      if (created.length > 0) {
        await window.rionStudio.deleteMacros({ ids: created.map((macro) => macro.id) })
          .catch(() => undefined);
      }
      reportError(importError);
      return false;
    } finally {
      isImportingRef.current = false;
      setIsImporting(false);
    }
  }

  return {
    handleImportSharedMacros,
    handleStopAllMacros,
    isImporting,
    isStoppingAll,
    setTagFilter,
    tagFilter,
    trial,
    sourcePickerDialog: sourcePicker.dialog,
    busyMacroIds,
    busyRunKeys,
    collapsedGroupKeys,
    focusedMacroId,
    handleCopyMacro,
    handleDeleteMacro,
    handleDeleteMacros,
    handleStartMacro,
    handleStartMacros,
    handleSetMacroEnabled,
    handleSetMacrosEnabled,
    handleStopMacro,
    handleStopMacros,
    isSavingMacro,
    listScrollTopRef,
    openListForRole,
    openListForMacro,
    query,
    roleFilterId,
    saveMacro,
    setQuery,
    setFocusedMacroId,
    setRoleFilterId,
    setSort,
    setViewMode,
    sort,
    toggleMacroGroup,
    viewMode
  };
}

function uniqueMacros(macros: Macro[]): Macro[] {
  return [...new Map(macros.map((macro) => [macro.id, macro])).values()];
}

function reportMacroOperationFailures(
  succeededCount: number,
  results: PromiseSettledResult<unknown>[],
  reportError: (error: unknown) => void,
  setNotice: ((message: string | null) => void) | undefined,
  t: Translator
): void {
  const failures = results.filter(
    (result): result is PromiseRejectedResult => result.status === "rejected"
  );
  if (failures.length === 0) {
    return;
  }
  if (results.length === 1) {
    reportError(failures[0].reason);
    return;
  }

  const message = t("macros.bulk.partialFailure")
    .replace("{succeeded}", String(succeededCount))
    .replace("{failed}", String(failures.length));
  setNotice?.(message);
  reportError(new Error(message));
}
