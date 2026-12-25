import { Check, Hand, ListChecks, Plus, Pointer, Repeat, Repeat1, Save } from "lucide-react";

import { type FormEvent, type JSX, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useLocation, useNavigate, useParams } from "react-router";

import { EditorNotFound, EditorPage } from "../../components/EditorPage";

import { TagField } from "../../components/TagField";

import { moveItemById } from "../../app/reorderItems";

import { Button } from "../../components/ui/button";

import { Input } from "../../components/ui/input";

import { Switch } from "../../components/ui/switch";

import { FormField, HelpPanel, SegmentedControl, Surface } from "../../components/ui/patterns";

import { areEditorFormsEqual, createMacroFormState, createNewMacroForm } from "../../app/editorFormState";
import { useRetainedEntity } from "../../app/retainedEntity";

import { readRequestedMacroRoleIds } from "../../app/editorNavigation";

import type { MacroFormState } from "../../app/types";

import { useUnsavedChangesGuard } from "../../hooks/useUnsavedChangesGuard";

import { getPointerDragTargetId, usePointerDrag } from "../../hooks/usePointerDrag";

import type { Translator } from "../../i18n";

import { cn } from "../../lib/utils";

import { areMacroTriggersEqual, isReservedBrowserZoomMacroTrigger, isReservedQuickAccessMacroTrigger, isReservedRuntimeTabSwitchMacroTrigger, macroShortcutSourcesOverlap, MACRO_OVERLAY_TRIGGER } from "../../../../shared/macroShortcuts";

import { areValidMacroLoopLimits, DEFAULT_MACRO_SETTINGS, MACRO_DELAY_MAX_MS } from "../../../../shared/macroSettings";

import { collectTags } from "../../../../shared/tags";

import type { Game, Macro, MacroActivationMode, MacroKeyAction, MacroRepeat, MacroSettings, MacroStep, Role } from "../../../../shared/types";

import { createClientId, getMacroTargetOptions, isValidMacroInterval, type MacroTargetOption } from "./macroUtils";

import { MacroStepEditor, createStep, duplicateStepState } from "./MacroStepEditor";

import { MacroCommandImportDialog, MacroHelpSection, MacroIntervalControl, ShortcutRecorder } from "./MacroEditorControls";

import { MACRO_COMMAND_MAX_STEPS as MACRO_MAX_STEPS } from "./macroCommandParser";

import { MacroMindMapPanel } from "./MacroMindMap";

import { MacroExecutionFields } from "./MacroExecutionFields";

import { useMacroFormHistory } from "./macroFormHistory";

import { MacroLoopLimitFields } from "./MacroLoopLimitFields";

import { MacroStepToolbar, type MacroTrialControl } from "./MacroStepToolbar";

import { findMacroStepError } from "./macroStepValidation";

import { applyMacroTemplate, MACRO_TEMPLATES } from "./macroTemplates";

import type { MacroTrialRun } from "./useMacroTrial";

interface MacroEditorRouteProps {
  games: Game[];
  isSaving: boolean;
  macroSettings?: MacroSettings;
  macros: Macro[];
  roles: Role[];
  t: Translator;
  onSave: (form: MacroFormState) => Promise<Macro | undefined>;
  trial?: MacroEditorTrial;
}

export interface MacroEditorTrial {
  getError: (run: MacroTrialRun | undefined) => string | undefined;
  isRunning: (run: MacroTrialRun | undefined) => boolean;
  isStarting: boolean;
  onStart: (form: MacroFormState) => Promise<MacroTrialRun | undefined>;
  onStop: (run: MacroTrialRun) => Promise<void>;
}

function MacroEditorRoute(props: MacroEditorRouteProps): JSX.Element {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { entity: selectedMacro, isRemoved } = useRetainedEntity(
    id,
    id ? props.macros.find((macro) => macro.id === id) : undefined
  );

  if (id && !selectedMacro) {
    return (
      <EditorNotFound
        title={props.t("editor.notFound.title")}
        description={props.t("editor.notFound.macro")}
        actionLabel={props.t("editor.back.macros")}
        onAction={() => navigate("/macros", { replace: true })}
      />
    );
  }

  const requestedRoleIds = readRequestedMacroRoleIds(location.search);
  const initialForm = selectedMacro
    ? createMacroFormState(selectedMacro)
    : createNewMacroForm(props.macros, props.roles, props.t, requestedRoleIds);
  return <MacroEditor key={id ?? `new:${requestedRoleIds?.join(",") ?? ""}`} {...props} initialForm={initialForm} isRemoved={isRemoved} />;
}

function MacroEditor({
  initialForm,
  games,
  isRemoved,
  isSaving,
  macroSettings = DEFAULT_MACRO_SETTINGS,
  macros,
  roles,
  t,
  onSave,
  trial
}: MacroEditorRouteProps & { initialForm: MacroFormState; isRemoved: boolean }): JSX.Element {
  const navigate = useNavigate();
  const initialFormRef = useRef(initialForm);
  const { canRedo, canUndo, form, redo, setForm, undo } = useMacroFormHistory(initialForm);
  const [trialRun, setTrialRun] = useState<MacroTrialRun>();
  const isDirty = !areEditorFormsEqual(initialFormRef.current, form);
  const shortcutConflict = useMemo(() => {
    if (!form.trigger) {
      return undefined;
    }
    if (areMacroTriggersEqual(form.trigger, MACRO_OVERLAY_TRIGGER)) {
      return t("macroForm.shortcutReserved");
    }
    if (isReservedBrowserZoomMacroTrigger(form.trigger)) {
      return t("macroForm.shortcutBrowserZoomReserved");
    }
    if (isReservedRuntimeTabSwitchMacroTrigger(form.trigger)) {
      return t("macroForm.shortcutRuntimeTabReserved");
    }
    if (isReservedQuickAccessMacroTrigger(form.trigger)) {
      return t("macroForm.shortcutQuickAccessReserved");
    }

    const conflictingMacro = macros.find(
      (macro) =>
        macro.id !== form.id &&
        areMacroTriggersEqual(macro.trigger, form.trigger) &&
        macroShortcutSourcesOverlap(macro, form)
    );
    return conflictingMacro
      ? t("macroForm.shortcutConflict").replace("{name}", () => conflictingMacro.name)
      : undefined;
  }, [form, macros, t]);
  const macroTargetOptions = useMemo(
    () => getMacroTargetOptions(macros, form.id),
    [form.id, macros]
  );
  const macroStepError = form.steps.some((step) => step.type === "macro" && !macroTargetOptions.some(
    (option) => option.macro.id === step.macroId && !option.unavailableReason
  ))
    ? t("macroForm.saveHint.invalidMacroTarget")
    : undefined;
  const stepValueError = findMacroStepError(form.steps, t);
  const loopLimitError = form.repeat.type === "loop" && !areValidMacroLoopLimits(form.repeat)
    ? t("macroForm.saveHint.invalidLoopLimit")
    : undefined;
  const activationError = form.activationMode === "hold" && !form.trigger
    ? t("macroForm.saveHint.holdNeedsShortcut")
    : undefined;
  const shortcutSourceError = (form.trigger || form.executionMode === "source_role") &&
    form.shortcutSourceScope.type === "selected_roles" &&
    form.shortcutSourceScope.roleIds.length === 0
    ? t(form.executionMode === "source_role" ? "macroForm.execution.sourceRequired" : "macroForm.saveHint.needsShortcutSourceRole")
    : undefined;
  const nameError = form.name.trim().length === 0
    ? t("macroForm.saveHint.needsName")
    : undefined;
  // Core rejects more than MACRO_MAX_STEPS steps (MACRO_STEPS_TOO_MANY).
  const stepCountError = form.steps.length > MACRO_MAX_STEPS
    ? t("macroForm.saveHint.tooManySteps").replace("{count}", String(MACRO_MAX_STEPS))
    : undefined;
  const canSubmit =
    !nameError &&
    (form.executionMode === "source_role" || form.roleIds.length > 0 || Boolean(form.id)) &&
    form.steps.length > 0 &&
    !stepCountError &&
    (form.repeat.type === "once" || isValidMacroInterval(form.repeat.intervalMs)) &&
    !activationError &&
    !shortcutSourceError &&
    !stepValueError &&
    !loopLimitError &&
    !macroStepError &&
    !shortcutConflict;
  const saveHint = shortcutConflict ?? shortcutSourceError ?? activationError ?? stepValueError ?? loopLimitError ?? macroStepError ?? nameError ?? stepCountError ?? (
    form.executionMode !== "source_role" && form.roleIds.length === 0
      ? t(form.id ? "macroForm.saveHint.unassigned" : "macroForm.saveHint.needsRole")
      : form.steps.length === 0
        ? t("macroForm.saveHint.needsStep")
        : form.repeat.type === "loop" && !isValidMacroInterval(form.repeat.intervalMs)
          ? t("macroForm.saveHint.invalidInterval").replace("{max}", MACRO_DELAY_MAX_MS.toLocaleString("en-US"))
        : t("macroForm.saveHint.ready")
  );
  const confirmationOptions = useMemo(() => ({
    title: t("confirm.unsaved.title"),
    description: t("confirm.unsaved.description"),
    cancelLabel: t("confirm.unsaved.continue"),
    confirmLabel: t("confirm.unsaved.discard"),
    tone: "destructive" as const
  }), [t]);
  const allowNavigation = useUnsavedChangesGuard(isDirty, confirmationOptions, isSaving);

  function handleCancel(): void {
    navigate("/macros", { replace: true });
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      // A recorder or an open dialog owns its own keys.
      if (event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey) || isSaving ||
        (event.target instanceof Element && event.target.closest("dialog"))) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && !(key === "y" && event.ctrlKey && !event.shiftKey)) return;
      event.preventDefault();
      if (key === "y" || event.shiftKey) redo();
      else undo();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isSaving, redo, undo]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const savedMacro = await onSave(form);
    if (savedMacro) {
      allowNavigation();
      navigate("/macros", { replace: true });
    }
  }

  // A clean form has nothing to protect, so a removed macro reads exactly as it
  // did before. Only unsaved work keeps the editor open.
  if (isRemoved && !isDirty) {
    return (
      <EditorNotFound
        title={t("editor.notFound.title")}
        description={t("editor.notFound.macro")}
        actionLabel={t("editor.back.macros")}
        onAction={handleCancel}
      />
    );
  }

  return (
    <EditorPage
      backActionLabel={t("editor.back")}
      backLabel={t("editor.back.macros")}
      canSubmit={canSubmit && !isRemoved}
      description={form.id ? t("macroForm.description.edit") : t("macroForm.description.new")}
      isSaving={isSaving}
      onCancel={handleCancel}
      onSubmit={(event) => void handleSubmit(event)}
      removedNotice={isRemoved ? t("editor.removed.notice") : undefined}
      saveHint={saveHint}
      saveIcon={form.id ? <Save size={16} /> : <Check size={16} />}
      saveLabel={form.id ? t("macroForm.saveChanges") : t("macroForm.createMacro")}
      title={t(form.id ? "macroForm.title.edit" : "macroForm.title.new")}
      contentClassName="editor-layout editor-layout-macro"
    >
      <MacroForm
        form={form}
        games={games}
        isSaving={isSaving}
        macroSettings={macroSettings}
        macroTargetOptions={macroTargetOptions}
        macros={macros}
        roles={roles}
        shortcutConflict={shortcutConflict}
        shortcutSourceError={shortcutSourceError}
        t={t}
        onChange={setForm}
        stepToolbar={(
          <MacroStepToolbar
            canRedo={canRedo}
            canTry={!stepValueError && !macroStepError && !nameError && !stepCountError && !shortcutSourceError &&
              form.steps.some((step) => !step.disabled) && !isRemoved}
            canUndo={canUndo}
            isSaving={isSaving}
            t={t}
            trial={createTrialControl(trial, form, trialRun, setTrialRun)}
            onRedo={redo}
            onUndo={undo}
          />
        )}
      />
    </EditorPage>
  );
}

function createTrialControl(
  trial: MacroEditorTrial | undefined,
  form: MacroFormState,
  run: MacroTrialRun | undefined,
  setRun: (run: MacroTrialRun) => void
): MacroTrialControl | undefined {
  return trial && {
    error: trial.getError(run),
    isRunning: trial.isRunning(run),
    isStarting: trial.isStarting,
    onStart: () => void trial.onStart(form).then((next) => next && setRun(next)),
    onStop: () => {
      if (run) void trial.onStop(run);
    }
  };
}

interface MacroFormProps {
  form: MacroFormState;
  games: Game[];
  isSaving: boolean;
  macroSettings: MacroSettings;
  macroTargetOptions: MacroTargetOption[];
  macros: Macro[];
  onChange: (form: MacroFormState | ((current: MacroFormState) => MacroFormState)) => void;
  roles: Role[];
  shortcutConflict?: string;
  shortcutSourceError?: string;
  stepToolbar: JSX.Element;
  t: Translator;
}

function MacroForm({
  form,
  games,
  isSaving,
  macroSettings,
  macroTargetOptions,
  macros,
  onChange,
  roles,
  shortcutConflict,
  shortcutSourceError,
  stepToolbar,
  t
}: MacroFormProps): JSX.Element {
  const firstCallableMacroTargetId = macroTargetOptions.find(
    (option) => !option.unavailableReason
  )?.macro.id;
  const addStepOptions: Array<{
    action?: MacroKeyAction;
    label: string;
    type: MacroStep["type"];
  }> = [
    { type: "key", action: "tap", label: t("macroForm.addKey") },
    { type: "key", action: "hold_for_duration", label: t("macroForm.addTimedHold") },
    { type: "key", action: "hold_until_stop", label: t("macroForm.addHold") },
    { type: "click", label: t("macroForm.addClick") },
    { type: "drag", label: t("macro.step.drag") },
    { type: "scroll", label: t("macro.step.scroll") },
    { type: "delay", label: t("macroForm.addDelay") },
    { type: "macro", label: t("macroForm.addMacro") }
  ];
  const [isCommandImportOpen, setIsCommandImportOpen] = useState(false);
  const [mindMapStepId, setMindMapStepId] = useState<string>();
  const [keyboardMovedStepId, setKeyboardMovedStepId] = useState<string | null>(null);
  const isAtStepLimit = form.steps.length >= MACRO_MAX_STEPS;
  const stepDrag = usePointerDrag<string>({
    disabled: isSaving,
    getScrollContainer: () => document.querySelector<HTMLElement>("#app-editor-form"),
    getTargetId: (clientX, clientY) =>
      getPointerDragTargetId(clientX, clientY, "data-macro-step-id"),
    onDrop: (sourceStepId, targetStepId) => {
      if (sourceStepId !== targetStepId) {
        moveStepById(sourceStepId, targetStepId);
      }
    }
  });

  function update(updater: (current: MacroFormState) => MacroFormState): void {
    onChange(updater);
  }

  function updateRepeat(repeat: MacroRepeat): void {
    update((current) => ({ ...current, repeat }));
  }

  function addStep(type: MacroStep["type"], keyAction?: MacroKeyAction): void {
    const step = createStep(type, undefined, firstCallableMacroTargetId, keyAction);
    update((current) => current.steps.length >= MACRO_MAX_STEPS
      ? current
      : { ...current, steps: [...current.steps, step] });
  }

  const updateStep = useCallback((nextStep: MacroStep): void => {
    onChange((current) => ({
      ...current,
      steps: current.steps.map((step) => (step.id === nextStep.id ? nextStep : step))
    }));
  }, [onChange]);

  // Reordering moves the DOM node, which drops focus; keep it on the moved handle.
  useEffect(() => {
    if (!keyboardMovedStepId) return;
    setKeyboardMovedStepId(null);
    document.querySelector<HTMLElement>(
      `[data-macro-step-id="${CSS.escape(keyboardMovedStepId)}"] [data-macro-step-reorder-handle]`
    )?.focus();
  }, [form.steps, keyboardMovedStepId]);

  function moveStepById(stepId: string, targetStepId: string): void {
    update((current) => {
      const nextSteps = moveItemById(current.steps, stepId, targetStepId);
      return nextSteps === current.steps ? current : { ...current, steps: nextSteps };
    });
  }

  const moveStepBy = useCallback((stepId: string, delta: -1 | 1): void => {
    onChange((current) => {
      const target = current.steps[current.steps.findIndex((step) => step.id === stepId) + delta];
      return target ? { ...current, steps: moveItemById(current.steps, stepId, target.id) } : current;
    });
    setKeyboardMovedStepId(stepId);
  }, [onChange]);

  const duplicateStep = useCallback((stepId: string): void => {
    onChange((current) => {
      const index = current.steps.findIndex((step) => step.id === stepId);
      if (index === -1 || current.steps.length >= MACRO_MAX_STEPS) {
        return current;
      }

      const step = current.steps[index];
      const copy = duplicateStepState(step);
      const steps = [...current.steps];
      steps.splice(index + 1, 0, copy);
      return { ...current, steps };
    });
  }, [onChange]);

  const removeStep = useCallback((stepId: string): void => {
    onChange((current) => ({ ...current, steps: current.steps.filter((step) => step.id !== stepId) }));
  }, [onChange]);

  function selectMindMapStep(stepId: string): void {
    setMindMapStepId(stepId);
    Array.from(document.querySelectorAll<HTMLElement>("[data-macro-step-id]"))
      .find((element) => element.dataset.macroStepId === stepId)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  return (
    <>
          <aside className="grid content-start gap-4">
            <Surface className="p-4" padding="none" variant="inset">
              <FormField
                htmlFor="macro-name"
                label={t("macroForm.name")}
                description={t("macroForm.nameDescription")}
              >
                <Input
                  disabled={isSaving}
                  id="macro-name"
                  maxLength={80}
                  name="name"
                  placeholder={t("macroForm.namePlaceholder")}
                  required
                  value={form.name}
                  onChange={(event) => update((current) => ({ ...current, name: event.target.value }))}
                />
              </FormField>
            </Surface>
            <Surface className="p-4" padding="none" variant="inset">
              <FormField
                className="flex-row items-center gap-4"
                label={t("macroForm.enabled")}
                description={t("macroForm.enabledDescription")}
              >
                <Switch
                  aria-label={t("macroForm.enabled")}
                  checked={form.enabled}
                  disabled={isSaving}
                  title={t(form.enabled ? "macros.disable" : "macros.enable")}
                  onCheckedChange={(enabled) => update((current) => ({ ...current, enabled }))}
                />
              </FormField>
            </Surface>

            <Surface className="grid gap-4 p-4" padding="none" variant="inset">
              <FormField label={t("macroForm.shortcut")} description={t("macroForm.shortcutDescription")}>
                <ShortcutRecorder
                  disabled={isSaving}
                  trigger={form.trigger}
                  t={t}
                  onChange={(trigger) => update((current) => {
                    return {
                      ...current,
                      trigger,
                      activationMode: trigger ? current.activationMode : "press",
                      shortcutSourceScope: current.executionMode === "source_role" ? current.shortcutSourceScope : trigger
                        ? current.trigger
                          ? current.shortcutSourceScope
                          : { type: "all_execution_roles" }
                        : { type: "all_execution_roles" }
                    };
                  })}
                />
                {shortcutConflict || shortcutSourceError ? (
                  <p className="mt-2 text-caption font-semibold text-destructive">
                    {shortcutConflict ?? shortcutSourceError}
                  </p>
                ) : null}
              </FormField>

              {form.trigger ? (
                <FormField
                  label={t("macroForm.activation")}
                  description={t("macroForm.activationDescription")}
                >
                  <SegmentedControl<MacroActivationMode>
                    className={cn(
                      "w-full grid-cols-2 p-0.5 [&>button]:h-6",
                      isSaving && "pointer-events-none opacity-45"
                    )}
                    aria-disabled={isSaving}
                    items={[
                      { value: "press", label: t("macroForm.activation.press"), icon: Pointer },
                      { value: "hold", label: t("macroForm.activation.hold"), icon: Hand }
                    ]}
                    value={form.activationMode ?? "press"}
                    onValueChange={(activationMode) => {
                      if (!isSaving) update((current) => ({ ...current, activationMode }));
                    }}
                  />
                </FormField>
              ) : null}

            </Surface>

            <Surface className="p-4" padding="none" variant="inset">
              <FormField label={t("macroForm.repeat")} description={t("macroForm.repeatDescription")}>
                <div className="grid gap-2">
                  <SegmentedControl<MacroRepeat["type"]>
                    className={cn(
                      "w-full grid-cols-2 p-0.5 [&>button]:h-6",
                      isSaving && "pointer-events-none opacity-45"
                    )}
                    aria-disabled={isSaving}
                    items={[
                      { value: "once", label: t("macros.repeat.once"), icon: Repeat1 },
                      { value: "loop", label: t("macroForm.repeat.loop"), icon: Repeat }
                    ]}
                    value={form.repeat.type}
                    onValueChange={(repeatType) => {
                      if (isSaving) {
                        return;
                      }

                      updateRepeat(
                        repeatType === "loop"
                          ? form.repeat.type === "loop"
                            ? form.repeat
                            : { type: "loop", intervalMs: macroSettings.defaultLoopDelayMs }
                          : { type: "once" }
                      );
                    }}
                  />
                  {form.repeat.type === "loop" ? (
                    <>
                      <MacroIntervalControl
                        disabled={isSaving}
                        t={t}
                        value={form.repeat.intervalMs}
                        onChange={(intervalMs) => update((current) => current.repeat.type === "loop"
                          ? { ...current, repeat: { ...current.repeat, intervalMs } }
                          : current)}
                      />
                      <MacroLoopLimitFields
                        disabled={isSaving}
                        repeat={form.repeat}
                        t={t}
                        onChange={updateRepeat}
                      />
                    </>
                  ) : null}
                </div>
              </FormField>
            </Surface>

            <MacroExecutionFields form={form} games={games} roles={roles} isSaving={isSaving} t={t} onChange={onChange} />

            <div className="editor-layout-macro-help grid gap-4" data-macro-help-list>
              <HelpPanel data-macro-help="activation">
                <MacroHelpSection title={t("macroForm.help.activationTitle")}>
                  <li>{t("macroForm.help.activationRoles")}</li>
                  <li>{t("macroForm.help.activationShortcutSources")}</li>
                  <li>{t("macroForm.help.activationModes")}</li>
                  <li>{t("macroForm.help.activationRepeat")}</li>
                </MacroHelpSection>
              </HelpPanel>

              <HelpPanel data-macro-help="calls">
                <MacroHelpSection title={t("macroForm.help.callsTitle")}>
                  <li>{t("macroForm.help.callsRequirements")}</li>
                  <li>{t("macroForm.help.callsWait")}</li>
                  <li>{t("macroForm.help.callsTrigger")}</li>
                  <li>{t("macroForm.help.callsDuplicate")}</li>
                </MacroHelpSection>
              </HelpPanel>

              <HelpPanel data-macro-help="stop">
                <MacroHelpSection title={t("macroForm.help.stopTitle")}>
                  <li>{t("macroForm.help.stopRun")}</li>
                  <li>{t("macroForm.help.stopChild")}</li>
                  <li>{t("macroForm.help.stopRole")}</li>
                </MacroHelpSection>
              </HelpPanel>
            </div>

            <Surface className="p-4" padding="none" variant="inset">
              <TagField
                description={t("macroForm.tagsDescription")}
                disabled={isSaving}
                id="macro-tags"
                suggestions={collectTags(macros)}
                t={t}
                tags={form.tags ?? []}
                onChange={(tags) => update((current) => ({ ...current, tags }))}
              />
            </Surface>
          </aside>

          <div className="grid content-start gap-4">

            <Surface className="grid content-start gap-3 p-4" padding="none" variant="inset">
              <FormField label={t("macroForm.steps")} description={t("macroForm.stepsDescription")}>
                <div className="grid gap-3">
                  {stepToolbar}
                  {form.steps.length === 0 ? (
                    <div className="glass-control grid min-h-44 place-items-center rounded-md border border-dashed border-border/60 p-6 text-center">
                      <div className="grid max-w-xs gap-2 text-muted-foreground">
                        <ListChecks className="mx-auto" size={24} />
                        <p className="text-xs font-semibold leading-5">{t("macroForm.stepsEmpty")}</p>
                        <p className="text-caption font-medium">{t("macroForm.stepsEmptyHint")}</p>
                      </div>
                      <MacroTemplatePicker disabled={isSaving} form={form} t={t} onChange={onChange} />
                    </div>
                  ) : (
                    <div className="glass-control grid overflow-hidden rounded-md [&>*:last-child]:border-b-0">
                      {form.steps.map((step, index) => (
                        <MacroStepEditor
                          key={step.id}
                          index={index}
                          isDragging={stepDrag.activePayload === step.id}
                          isDropTarget={stepDrag.targetId === step.id && stepDrag.activePayload !== step.id}
                          isMindMapTarget={mindMapStepId === step.id}
                          canDuplicate={!isAtStepLimit}
                          isSaving={isSaving}
                          macroTargetOptions={macroTargetOptions}
                          step={step}
                          t={t}
                          onReorderPointerDown={stepDrag.start}
                          onMove={moveStepBy}
                          onDuplicate={duplicateStep}
                          onRemove={removeStep}
                          onUpdate={updateStep}
                        />
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/50 pt-3">
                    {isAtStepLimit ? (
                      <p className="mr-auto text-caption font-medium text-muted-foreground">
                        {t("macroForm.stepLimitReached").replace("{count}", String(MACRO_MAX_STEPS))}
                      </p>
                    ) : null}
                    {addStepOptions.map((option) => (
                      <Button
                        key={`${option.type}-${option.label}-${option.action ?? "default"}`}
                        type="button"
                        variant="outline"
                        onClick={() => addStep(option.type, option.action)}
                        disabled={isSaving || isAtStepLimit}
                      >
                        <Plus size={14} />
                        {option.label}
                      </Button>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setIsCommandImportOpen(true)}
                      disabled={isSaving || isAtStepLimit}
                    >
                      <Plus size={14} />
                      {t("macroForm.addCommand")}
                    </Button>
                  </div>
                </div>
              </FormField>
            </Surface>

            <MacroMindMapPanel
              form={form}
              macros={macros}
              roles={roles}
              selectedStepId={mindMapStepId}
              t={t}
              onClearStepSelection={() => setMindMapStepId(undefined)}
              onSelectStep={selectMindMapStep}
            />
          </div>

          <MacroCommandImportDialog
            currentMacroId={form.id}
            existingStepCount={form.steps.length}
            isOpen={isCommandImportOpen}
            macros={macros}
            t={t}
            onClose={() => setIsCommandImportOpen(false)}
            onImport={(steps) => {
              update((current) => ({
                ...current,
                steps: [
                  ...current.steps,
                  ...steps.map((step) => ({ ...step, id: createClientId() }))
                ]
              }));
              setIsCommandImportOpen(false);
            }}
          />
    </>
  );
}

function MacroTemplatePicker({
  disabled,
  form,
  onChange,
  t
}: {
  disabled: boolean;
  form: MacroFormState;
  onChange: (form: MacroFormState) => void;
  t: Translator;
}): JSX.Element {
  return (
    <div className="mt-3 grid w-full gap-2 text-left" data-macro-templates>
      <div>
        <p className="text-control font-semibold text-foreground">{t("macroTemplate.title")}</p>
        <p className="text-caption text-muted-foreground">{t("macroTemplate.hint")}</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {MACRO_TEMPLATES.map((template) => (
          <Button
            key={template.id}
            type="button"
            variant="outline"
            className="h-auto min-w-0 flex-col items-start gap-0.5 whitespace-normal px-3 py-2 text-left"
            data-macro-template={template.id}
            disabled={disabled}
            onClick={() => onChange(applyMacroTemplate(form, template))}
          >
            <span className="text-control font-semibold">{t(template.nameKey)}</span>
            <span className="text-caption font-normal text-muted-foreground">{t(template.descriptionKey)}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}

export default MacroEditorRoute;

export { MacroCommandImportDialog } from "./MacroEditorControls";
