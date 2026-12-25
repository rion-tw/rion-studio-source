import { useRef, useState } from "react";

import type { MacroFormState } from "../../app/types";
import { translateErrorMessage, type Translator } from "../../i18n";
import { sourceRoleDependencies } from "../../../../shared/macroExecution";
import type { CreateMacroInput, Macro, MacroRunStatus } from "../../../../shared/types";
import { isMacroRunActive } from "./macroUtils";

const DRAFT_MACRO_ID = "draft";

/** One trial. Its start time tells it apart from other runs of the same Macro. */
export interface MacroTrialRun {
  macroId: string;
  startedAt: string;
}

export function createMacroInput(form: MacroFormState): CreateMacroInput {
  return {
    executionMode: form.executionMode ?? "selected_roles",
    enabled: form.enabled,
    activationMode: form.activationMode,
    name: form.name,
    roleIds: form.executionMode === "source_role" ? [] : form.roleIds,
    shortcutSourceScope: form.shortcutSourceScope,
    repeat: form.repeat,
    steps: form.steps,
    ...(form.tags ? { tags: form.tags } : {}),
    trigger: form.trigger ?? null
  };
}

/**
 * Runs the editor's unsaved steps once. Core owns the run: `macroStatuses` says
 * whether it is active and how it failed, so nothing here tracks elapsed time.
 * The editor that started a trial keeps its `MacroTrialRun`; no other one sees it.
 */
export function useMacroTrial({
  beginErrorOperation,
  macroStatuses,
  macros,
  pickSources,
  t
}: {
  beginErrorOperation: () => (error: unknown) => void;
  macroStatuses: readonly MacroRunStatus[];
  macros: Macro[];
  pickSources: (targets: Macro[], catalogue?: Macro[]) => Promise<Record<string, string> | null>;
  t: Translator;
}) {
  const [isStarting, setIsStarting] = useState(false);
  const isStartingRef = useRef(false);

  const findStatus = (run: MacroTrialRun | undefined, matches: (status: MacroRunStatus) => boolean) =>
    run && macroStatuses.find((status) =>
      status.macroId === run.macroId && status.startedAt === run.startedAt && matches(status));

  async function onStart(form: MacroFormState): Promise<MacroTrialRun | undefined> {
    if (isStartingRef.current) return undefined;
    isStartingRef.current = true;
    setIsStarting(true);
    const reportError = beginErrorOperation();
    try {
      const draft = createDraftMacro(form);
      const catalogue = [...macros.filter((macro) => macro.id !== draft.id), draft];
      const sources = sourceRoleDependencies(catalogue, draft.id).length > 0
        ? await pickSources([draft], catalogue)
        : {};
      if (!sources) return undefined;
      const [status] = await window.rionStudio.tryMacro({
        input: createMacroInput(form),
        ...(form.id === undefined ? {} : { macroId: form.id }),
        ...(sources[draft.id] === undefined ? {} : { sourceRoleId: sources[draft.id] })
      });
      return status && { macroId: status.macroId, startedAt: status.startedAt };
    } catch (error) {
      reportError(error);
      return undefined;
    } finally {
      isStartingRef.current = false;
      setIsStarting(false);
    }
  }

  async function onStop(run: MacroTrialRun): Promise<void> {
    const reportError = beginErrorOperation();
    try {
      await window.rionStudio.stopMacro(run.macroId);
    } catch (error) {
      reportError(error);
    }
  }

  function getError(run: MacroTrialRun | undefined): string | undefined {
    const failed = findStatus(run, (status) => status.state === "failed");
    return failed && t("macroForm.trial.failed").replace("{message}", () => failed.error
      ? translateErrorMessage(failed.error, t)
      : t("macros.status.failed"));
  }

  return {
    getError,
    isRunning: (run: MacroTrialRun | undefined) => findStatus(run, isMacroRunActive) !== undefined,
    isStarting,
    onStart,
    onStop
  };
}

function createDraftMacro(form: MacroFormState): Macro {
  return {
    id: form.id ?? DRAFT_MACRO_ID,
    executionMode: form.executionMode,
    enabled: true,
    activationMode: form.activationMode,
    name: form.name,
    roleIds: form.executionMode === "source_role" ? [] : form.roleIds,
    shortcutSourceScope: form.shortcutSourceScope,
    repeat: form.repeat,
    steps: form.steps,
    createdAt: "",
    updatedAt: ""
  };
}
