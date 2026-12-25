// Focused implementation extracted from MacroModal.tsx.
import { Copy, Eye, EyeOff, GripVertical, Trash2 } from "lucide-react";

import { type JSX, memo, type PointerEvent as ReactPointerEvent, useEffect, useState } from "react";

import { Button } from "../../components/ui/button";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";

import type { Translator } from "../../i18n";

import { cn } from "../../lib/utils";

import { canonicalizeMacroKeyModifiers } from "../../../../shared/macroKeys";

import { DEFAULT_MACRO_KEY_HOLD_DURATION_MS, MACRO_DRAG_DURATION_MAX_MS, MACRO_DRAG_DURATION_MIN_MS,
  MACRO_KEY_HOLD_DURATION_MIN_MS, MACRO_SCROLL_MAX_DELTA } from "../../../../shared/macroSettings";

import type { MacroCallMode, MacroKeyAction, MacroKeyModifier, MacroStep } from "../../../../shared/types";

import { createClientId, formatMacroCode, formatMacroKeyCombination,
  formatMacroModifierLabel, isMacroKeyCodeSupportedForCreation,
  type MacroTargetOption, isBareEscape, isPureModifierCode, selectableMacroKeyCodes } from
  "./macroUtils";

import { AffixedInput, RecordingButton, TimeUnitSelect, fromDisplayTime, getTimeUnitMax, getTimeUnitStep, toDisplayTime } from "./MacroEditorControls";

import type { TimeUnit } from "./MacroEditorControls";
import { MacroMouseButtonSelect, MacroPositionFields } from "./MacroPositionFields";
import { useExclusiveRecording } from "./useExclusiveRecording";

interface MacroStepEditorProps {
  canDuplicate?: boolean;
  index: number;
  isDragging: boolean;
  isDropTarget: boolean;
  isMindMapTarget?: boolean;
  isSaving: boolean;
  macroTargetOptions: MacroTargetOption[];
  onRemove: (stepId: string) => void;
  onReorderPointerDown: (event: ReactPointerEvent<HTMLElement>, stepId: string) => void;
  /** Keyboard reorder from the grip handle: -1 moves up, 1 moves down. */
  onMove: (stepId: string, delta: -1 | 1) => void;
  onDuplicate: (stepId: string) => void;
  onUpdate: (step: MacroStep) => void;
  step: MacroStep;
  t: Translator;
}

// A key step alone renders over a hundred select options, so an edit elsewhere in
// the form must not re-render every step: callers pass callbacks that stay stable.
export const MacroStepEditor = memo(function MacroStepEditor({
  canDuplicate = true,
  index,
  isDragging,
  isDropTarget,
  isMindMapTarget = false,
  isSaving,
  macroTargetOptions,
  onDuplicate,
  onMove,
  onRemove,
  onReorderPointerDown,
  onUpdate,
  step,
  t
}: MacroStepEditorProps): JSX.Element {
    return (
      <div
      data-testid={`macro-step-${step.id}`}
      data-macro-step-id={step.id}
      data-macro-step-disabled={step.disabled ? "" : undefined}
      className={cn(
        "glass-divider flex flex-wrap items-center gap-2 border-b p-2.5 transition-[box-shadow,opacity] duration-200",
        isDragging && "opacity-50",
        isDropTarget && "ring-2 ring-activity/70 ring-offset-2 ring-offset-background",
        step.disabled && "bg-muted/25",
        isMindMapTarget && "relative z-[1] bg-activity/8 ring-2 ring-inset ring-activity/45"
      )}
    >
      <Button
        className="touch-none cursor-grab active:cursor-grabbing"
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t("macroForm.dragStep")}
        aria-keyshortcuts="ArrowUp ArrowDown"
        title={`${t("macroForm.dragStep")} (↑ ${t("macroForm.moveUp")} / ↓ ${t("macroForm.moveDown")})`}
        data-macro-step-reorder-handle=""
        onPointerDown={(event) => onReorderPointerDown(event, step.id)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          onMove(step.id, event.key === "ArrowUp" ? -1 : 1);
        }}
        disabled={isSaving}
      >
        <GripVertical size={14} />
      </Button>

      <span className="mr-2 shrink-0 text-caption text-muted-foreground">
        {String(index + 1).padStart(2, "0")}
      </span>

      <Select
        value={step.type}
        onValueChange={(value) =>
          onUpdate(createStep(
            value as MacroStep["type"],
            step.id,
            macroTargetOptions.find((option) => !option.unavailableReason)?.macro.id
          ))
        }
        disabled={isSaving}
      >
        <SelectTrigger className="w-fit shrink-0" aria-label={t("macroForm.stepType")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {macroStepTypeOrder.map((type) => (
            <SelectItem key={type} value={type}>
              {getMacroStepTypeLabel(type, t)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <MacroStepFields
        className={cn("ml-0 flex-1", step.disabled && "opacity-55")}
        isSaving={isSaving}
        macroTargetOptions={macroTargetOptions}
        step={step}
        t={t}
        onUpdate={onUpdate}
      />

      <div className="ml-auto flex shrink-0 justify-end gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t(step.disabled ? "macroForm.enableStep" : "macroForm.disableStep")}
          aria-pressed={Boolean(step.disabled)}
          title={t(step.disabled ? "macroForm.enableStep" : "macroForm.disableStep")}
          onClick={() => onUpdate({ ...step, disabled: step.disabled ? undefined : true })}
          disabled={isSaving}
        >
          {step.disabled ? <EyeOff size={14} /> : <Eye size={14} />}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          title={t("macros.copy")}
          onClick={() => onDuplicate(step.id)}
          disabled={isSaving || !canDuplicate}
        >
          <Copy size={14} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          title={t("macroForm.removeStep")}
          onClick={() => onRemove(step.id)}
          disabled={isSaving}
        >
          <Trash2 size={14} />
        </Button>
      </div>
    </div>
  );
});

const macroStepTypeOrder: Array<MacroStep["type"]> = ["key", "click", "drag", "scroll", "delay", "macro"];

const macroKeyModifiers: MacroKeyModifier[] = ["primary", "ctrl", "alt", "shift", "meta"];

export const MODIFIERS_NONE_VALUE = "__no_modifiers__";

export function getModifierComboOptions(t: Translator): Array<{ value: string; label: string }> {
  const combinations: Array<{ value: string; label: string }> = [];

  for (let mask = 0; mask < (1 << macroKeyModifiers.length); mask += 1) {
    const selectedModifiers: MacroKeyModifier[] = [];

    for (let index = 0; index < macroKeyModifiers.length; index += 1) {
      if (mask & (1 << index)) {
        selectedModifiers.push(macroKeyModifiers[index]);
      }
    }

    if (
      selectedModifiers.includes("primary") &&
      (selectedModifiers.includes("ctrl") || selectedModifiers.includes("meta"))
    ) {
      continue;
    }

    const normalizedModifiers = canonicalizeMacroKeyModifiers(selectedModifiers);
    const value = normalizedModifiers.length > 0
      ? normalizedModifiers.join(",")
      : MODIFIERS_NONE_VALUE;
    const label = normalizedModifiers.length > 0
      ? normalizedModifiers.map((modifier) => formatMacroModifierLabel(modifier, t)).join(" + ")
      : t("macroForm.modifiersNone");

    combinations.push({ value, label });
  }

  return combinations.sort((left, right) => {
    const leftModifiers = left.value === MODIFIERS_NONE_VALUE
      ? []
      : left.value.split(",");
    const rightModifiers = right.value === MODIFIERS_NONE_VALUE
      ? []
      : right.value.split(",");

    if (leftModifiers.length !== rightModifiers.length) {
      return leftModifiers.length - rightModifiers.length;
    }

    const leftOrder = leftModifiers.map((item) => macroKeyModifiers.indexOf(item as MacroKeyModifier));
    const rightOrder = rightModifiers.map((item) => macroKeyModifiers.indexOf(item as MacroKeyModifier));

    for (let index = 0; index < leftOrder.length; index += 1) {
      if (leftOrder[index] !== rightOrder[index]) {
        return leftOrder[index] - rightOrder[index];
      }
    }

    return 0;
  });
}

export function parseModifierComboValue(value: string): MacroKeyModifier[] {
  if (value === MODIFIERS_NONE_VALUE) {
    return [];
  }

  if (!value) {
    return [];
  }

  const parsed = value
    .split(",")
    .map((rawModifier) => (
      macroKeyModifiers.includes(rawModifier as MacroKeyModifier)
        ? rawModifier as MacroKeyModifier
        : undefined
    ))
    .filter((modifier): modifier is MacroKeyModifier => modifier !== undefined);

  return canonicalizeMacroKeyModifiers(parsed);
}

function getMacroStepTypeLabel(type: MacroStep["type"], t: Translator): string {
  switch (type) {
    case "key":
      return t("macro.step.key");
    case "click":
      return t("macro.step.click");
    case "scroll":
      return t("macro.step.scroll");
    case "drag":
      return t("macro.step.drag");
    case "delay":
      return t("macro.step.delay");
    case "macro":
      return t("macro.step.macro");
  }
}

function getMacroTargetOptionLabel(
  option: MacroTargetOption,
  t: Translator,
  callMode: MacroCallMode = "wait"
): string {
  const details: string[] = [];
  if (option.macro.repeat.type === "loop") {
    details.push(t(callMode === "trigger"
      ? "macroForm.macroTargetRunsConfigured"
      : "macroForm.macroTargetRunsOnce"));
  }
  if (!option.macro.enabled) {
    details.push(t("macroForm.macroTargetDisabled"));
  }
  switch (option.unavailableReason) {
    case "self":
      details.push(t("macroForm.macroTargetSelf"));
      break;
    case "cycle":
      details.push(t("macroForm.macroTargetCreatesCycle"));
      break;
  }
  return details.length > 0
    ? `${option.macro.name} (${details.join(" · ")})`
    : option.macro.name;
}

function MacroStepFields({
  isSaving,
  macroTargetOptions,
  className,
  onUpdate,
  step,
  t
}: {
  className?: string;
  isSaving: boolean;
  macroTargetOptions: MacroTargetOption[];
  onUpdate: (step: MacroStep) => void;
  step: MacroStep;
  t: Translator;
}): JSX.Element {
  const [isRecording, setIsRecording] = useExclusiveRecording();
  const [timeUnit, setTimeUnit] = useState<TimeUnit>("s");
  const isKeyStep = step.type === "key";

  useEffect(() => {
    if (!isKeyStep) {
      setIsRecording(false);
    }
  }, [isKeyStep]);

  if (isKeyStep) {
    const modifiers = step.modifiers ?? [];
    const canonicalModifiers = canonicalizeMacroKeyModifiers(modifiers);
    const mainKeyIsModifier = isPureModifierCode(step.code);
    const modifierComboOptions = getModifierComboOptions(t);
    const selectedModifierValue = canonicalModifiers.length > 0
      ? canonicalModifiers.join(",")
      : MODIFIERS_NONE_VALUE;
    const updateKeyInput = (code: string, nextModifiers: MacroKeyModifier[]): void => {
      const normalizedModifiers = canonicalizeMacroKeyModifiers(nextModifiers);
      onUpdate({
        ...step,
        code,
        ...(normalizedModifiers.length > 0 ? { modifiers: normalizedModifiers } : { modifiers: undefined }),
        label: formatMacroKeyCombination(code, normalizedModifiers, t)
      });
    };

    return (
      <div className={cn("grid min-w-0 gap-2", className)}>
        <div className="flex min-w-0 items-center gap-2">
          <Select
            value={selectedModifierValue}
            onValueChange={(value) => updateKeyInput(step.code, parseModifierComboValue(value))}
            disabled={isSaving || isRecording || mainKeyIsModifier}
          >
            <SelectTrigger
              className="w-fit shrink-0"
              aria-label={t("macroForm.modifiers")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {modifierComboOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={step.code}
            onValueChange={(value) => updateKeyInput(value, canonicalModifiers)}
            disabled={isSaving || isRecording}
          >
            <SelectTrigger className="w-fit shrink-0" aria-label={t("macro.step.key")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {selectableMacroKeyCodes(step.code).map((code) => (
                <SelectItem
                  key={code}
                  value={code}
                  disabled={canonicalModifiers.length > 0 && isPureModifierCode(code)}
                >
                  {formatMacroCode(code)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <KeyRecorder
            disabled={isSaving}
            isRecording={isRecording}
            t={t}
            onRecordingChange={setIsRecording}
            onRecord={({ code, modifiers: recordedModifiers }) => updateKeyInput(code, recordedModifiers)}
          />
          <Select
            disabled={isSaving}
            value={step.action ?? "tap"}
            onValueChange={(action) => {
              const nextAction = action as MacroKeyAction;
              const { durationMs: _durationMs, ...stepWithoutDuration } = step;
              onUpdate(nextAction === "hold_for_duration"
                ? {
                    ...stepWithoutDuration,
                    action: nextAction,
                    durationMs: step.action === "hold_for_duration"
                      ? step.durationMs ?? DEFAULT_MACRO_KEY_HOLD_DURATION_MS
                      : DEFAULT_MACRO_KEY_HOLD_DURATION_MS
                  }
                : { ...stepWithoutDuration, action: nextAction });
            }}
          >
            <SelectTrigger className="w-fit shrink-0" aria-label={t("macroForm.keyAction")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="tap">{t("macroForm.keyAction.tap")}</SelectItem>
              <SelectItem value="hold_for_duration">
                {canonicalModifiers.length > 0
                  ? t("macroForm.keyAction.holdCombinationForDuration")
                  : t("macroForm.keyAction.holdForDuration")}
              </SelectItem>
              <SelectItem value="hold_until_stop">
                {canonicalModifiers.length > 0
                  ? t("macroForm.keyAction.holdCombination")
                  : t("macroForm.keyAction.hold")}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        {step.action === "hold_for_duration" ? (
          <div className="flex min-w-0 items-center gap-2">
            <AffixedInput
              aria-label={t("macroForm.holdDuration")}
              disabled={isSaving}
              max={getTimeUnitMax(timeUnit)}
              min={toDisplayTime(MACRO_KEY_HOLD_DURATION_MIN_MS, timeUnit)}
              step={getTimeUnitStep(timeUnit)}
              suffix={timeUnit}
              value={toDisplayTime(
                step.durationMs ?? DEFAULT_MACRO_KEY_HOLD_DURATION_MS,
                timeUnit
              )}
              widthClassName="w-fit shrink-0"
              onChange={(value) => onUpdate({
                ...step,
                durationMs: fromDisplayTime(value, timeUnit)
              })}
            />
            <TimeUnitSelect
              disabled={isSaving}
              t={t}
              unit={timeUnit}
              onChange={setTimeUnit}
            />
          </div>
        ) : null}
        {mainKeyIsModifier ? (
          <p className="text-caption text-muted-foreground">
            {t("macroForm.modifiersNeedMainKey")}
          </p>
        ) : null}
      </div>
    );
  }

  if (step.type === "click") {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2 md:flex-nowrap">
        <MacroMouseButtonSelect
          disabled={isSaving}
          t={t}
          value={step.button}
          onChange={(button) => onUpdate({ ...step, button })}
        />
        <MacroPositionFields isSaving={isSaving} step={step} t={t} onUpdate={onUpdate} />
      </div>
    );
  }

  if (step.type === "scroll") {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <MacroPositionFields isSaving={isSaving} step={step} t={t} onUpdate={onUpdate} />
        {(["deltaY", "deltaX"] as const).map((axis) => {
          const label = t(axis === "deltaY" ? "macroForm.scrollVertical" : "macroForm.scrollHorizontal");
          return (
            <AffixedInput
              key={axis}
              aria-label={label}
              disabled={isSaving}
              max={MACRO_SCROLL_MAX_DELTA}
              min={-MACRO_SCROLL_MAX_DELTA}
              prefix={label}
              step={1}
              suffix="px"
              value={step[axis]}
              widthClassName="w-full max-w-44 shrink-0"
              onChange={(value) => onUpdate({ ...step, [axis]: Math.round(value) })}
            />
          );
        })}
      </div>
    );
  }

  if (step.type === "drag") {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <MacroMouseButtonSelect
          disabled={isSaving}
          t={t}
          value={step.button}
          onChange={(button) => onUpdate({ ...step, button })}
        />
        <MacroPositionFields isSaving={isSaving} step={step} t={t} onUpdate={onUpdate} />
        <AffixedInput
          aria-label={t("macroForm.dragDuration")}
          disabled={isSaving}
          max={MACRO_DRAG_DURATION_MAX_MS}
          min={MACRO_DRAG_DURATION_MIN_MS}
          prefix={t("macroForm.dragDuration")}
          step={50}
          suffix="ms"
          value={step.durationMs}
          widthClassName="w-full max-w-44 shrink-0"
          onChange={(value) => onUpdate({ ...step, durationMs: Math.round(value) })}
        />
      </div>
    );
  }

  if (step.type === "macro") {
    const selectedTarget = macroTargetOptions.find((option) => option.macro.id === step.macroId);
    const hasCallableTarget = macroTargetOptions.some((option) => !option.unavailableReason);
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Select
          disabled={isSaving}
          value={step.callMode ?? "wait"}
          onValueChange={(callMode) => onUpdate({
            ...step,
            callMode: callMode as MacroCallMode
          })}
        >
          <SelectTrigger className="w-fit shrink-0" aria-label={t("macroForm.macroCallMode")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="wait">{t("macroForm.macroCallMode.wait")}</SelectItem>
            <SelectItem value="trigger">{t("macroForm.macroCallMode.trigger")}</SelectItem>
          </SelectContent>
        </Select>
        <Select
          disabled={isSaving || !hasCallableTarget}
          value={step.macroId || undefined}
          onValueChange={(macroId) => onUpdate({ ...step, macroId })}
        >
          <SelectTrigger className="w-fit max-w-full" aria-label={t("macroForm.macroTarget")}>
            <SelectValue placeholder={t("macroForm.macroTargetPlaceholder")} />
          </SelectTrigger>
          <SelectContent>
            {macroTargetOptions.map((option) => (
              <SelectItem
                key={option.macro.id}
                value={option.macro.id}
                disabled={Boolean(option.unavailableReason)}
              >
                {getMacroTargetOptionLabel(option, t, step.callMode ?? "wait")}
              </SelectItem>
            ))}
            {!selectedTarget && step.macroId ? (
              <SelectItem value={step.macroId}>{t("macroForm.macroTargetUnavailable")}</SelectItem>
            ) : null}
          </SelectContent>
        </Select>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 items-center gap-2">
      <AffixedInput
      aria-label={t("macroForm.delayMs")}
      disabled={isSaving}
      max={getTimeUnitMax(timeUnit)}
      min={0}
      step={getTimeUnitStep(timeUnit)}
      suffix={timeUnit}
      value={toDisplayTime(step.ms, timeUnit)}
      widthClassName="w-fit shrink-0"
      onChange={(value) => onUpdate({ ...step, ms: fromDisplayTime(value, timeUnit) })}
      />
      <TimeUnitSelect disabled={isSaving} t={t} unit={timeUnit} onChange={setTimeUnit} />
    </div>
  );
}

function KeyRecorder({
  disabled,
  isRecording,
  onRecord,
  onRecordingChange,
  t
}: {
  disabled: boolean;
  isRecording: boolean;
  onRecord: (input: { code: string; modifiers: MacroKeyModifier[] }) => void;
  onRecordingChange: (isRecording: boolean) => void;
  t: Translator;
}): JSX.Element {
  useEffect(() => {
    if (!isRecording) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent): void {
      event.preventDefault();
      event.stopPropagation();

      // A bare Escape cancels recording; Escape stays selectable from the key list.
      if (isBareEscape(event)) {
        onRecordingChange(false);
        return;
      }
      if (!isMacroKeyCodeSupportedForCreation(event.code)) {
        return;
      }

      onRecord({
        code: event.code,
        modifiers: canonicalizeMacroKeyModifiers([
          ...(event.ctrlKey ? ["ctrl" as const] : []),
          ...(event.altKey ? ["alt" as const] : []),
          ...(event.shiftKey ? ["shift" as const] : []),
          ...(event.metaKey ? ["meta" as const] : [])
        ])
      });
      onRecordingChange(false);
    }

    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isRecording, onRecord, onRecordingChange]);

  return (
    <RecordingButton
      disabled={disabled}
      isRecording={isRecording}
      t={t}
      onRecordingChange={onRecordingChange}
    />
  );
}

export function createStep(
  type: MacroStep["type"],
  id = createClientId(),
  macroId = "",
  keyAction: MacroKeyAction = "tap"
): MacroStep {
  switch (type) {
    case "key":
      return {
        id,
        type: "key",
        code: "Tab",
        action: keyAction,
        ...(keyAction === "hold_for_duration"
          ? { durationMs: DEFAULT_MACRO_KEY_HOLD_DURATION_MS }
          : {}),
        label: "Tab"
      };
    case "click":
      return {
        id,
        type: "click",
        unit: "reference-px",
        anchor: "center",
        xReferencePx: 0,
        yReferencePx: 0
      };
    case "scroll":
      return {
        id,
        type: "scroll",
        unit: "reference-px",
        anchor: "center",
        xReferencePx: 0,
        yReferencePx: 0,
        deltaX: 0,
        deltaY: 300
      };
    case "drag":
      return {
        id,
        type: "drag",
        unit: "reference-px",
        anchor: "center",
        xReferencePx: 0,
        yReferencePx: 0,
        toX: 100,
        toY: 0,
        durationMs: 500
      };
    case "delay":
      return {
        id,
        type: "delay",
        ms: 1000
      };
    case "macro":
      return {
        id,
        type: "macro",
        macroId,
        callMode: "wait"
      };
  }
}

export function duplicateStepState(step: MacroStep): MacroStep {
  return {
    ...step,
    id: createClientId()
  };
}
