import type {
  Macro,
  MacroActivationMode,
  MacroRepeat,
  MacroRunStatus,
  MacroStep,
  MacroKeyModifier,
  MacroTrigger,
  Role
} from "../../../../shared/types";
import {
  canonicalizeMacroKeyModifiers,
  isMacroModifierCode,
  NUMPAD_MACRO_KEY_CODES
} from "../../../../shared/macroKeys";
import { findMacroIdsDependingOn } from "../../../../shared/macroDependencies";
import { MACRO_DELAY_MAX_MS } from "../../../../shared/macroSettings";
import type { MacroFormState } from "../../app/types";
import type { TranslationKey, Translator } from "../../i18n";
import { readMacroStepPosition } from "./macroStepPosition";

export const MACRO_INTERVAL_PRESETS = [0, 250, 500, 1000, 2000, 5000, 10000] as const;
export const MACRO_INTERVAL_CUSTOM_VALUE = "custom";
export const MACRO_INTERVAL_OPTIONS = [...MACRO_INTERVAL_PRESETS, MACRO_INTERVAL_CUSTOM_VALUE] as const;

export function isMacroRunActive(status: MacroRunStatus | undefined): boolean {
  return status?.state === "running" || status?.state === "recovering";
}

export interface MacroTargetOption {
  macro: Macro;
  unavailableReason?: "self" | "cycle";
}

export function getMacroTargetOptions(
  macros: Macro[],
  currentMacroId?: string
): MacroTargetOption[] {
  const cyclicIds = currentMacroId ? findMacroIdsDependingOn(macros, currentMacroId) : new Set<string>();
  return macros.map((macro) => ({
    macro,
    unavailableReason: macro.id === currentMacroId ? "self" : cyclicIds.has(macro.id) ? "cycle" : undefined
  }));
}

export function isMacroIntervalPreset(value: number): boolean {
  return MACRO_INTERVAL_PRESETS.some((preset) => preset === value);
}

export function isValidMacroInterval(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= MACRO_DELAY_MAX_MS;
}

export function formatMacroIntervalPreset(value: number, t: Translator): string {
  if (value === 0) {
    return t("macroForm.intervalNone");
  }
  const translationKey = value < 1000
    ? "macroForm.intervalMilliseconds"
    : "macroForm.intervalSeconds";
  const displayValue = value < 1000 ? value : value / 1000;

  return t(translationKey).replace("{value}", String(displayValue));
}

/** Elapsed wall time as hours, minutes and seconds, without empty units. */
export function formatMacroRunDuration(durationMs: number, t: Translator): string {
  const seconds = Math.max(0, Math.round(durationMs / 1_000));
  const parts = [
    [Math.floor(seconds / 3_600), "macroRuns.duration.hours"],
    [Math.floor(seconds / 60) % 60, "macroRuns.duration.minutes"],
    [seconds % 60, "macroRuns.duration.seconds"]
  ] as const;
  const used = parts.filter(([value]) => value > 0);
  return (used.length > 0 ? used : parts.slice(-1))
    .map(([value, key]) => t(key).replace("{value}", String(value)))
    .join(" ");
}

export const commonMacroKeyCodes = [
  "Backquote",
  "Backspace",
  "Tab",
  "Escape",
  "Insert",
  "Home",
  "PageUp",
  "Delete",
  "End",
  "PageDown",
  "ArrowLeft",
  "ArrowUp",
  "ArrowRight",
  "ArrowDown",
  "Equal",
  "Minus",
  "Space",
  "Backslash",
  "Slash",
  "Period",
  "Comma",
  "Semicolon",
  "Quote",
  "BracketLeft",
  "BracketRight",
  "Enter",
  "Digit1",
  "Digit2",
  "Digit3",
  "Digit4",
  "Digit5",
  "Digit6",
  "Digit7",
  "Digit8",
  "Digit9",
  "Digit0",
  "KeyA",
  "KeyB",
  "KeyC",
  "KeyD",
  "KeyE",
  "KeyF",
  "KeyG",
  "KeyH",
  "KeyI",
  "KeyJ",
  "KeyK",
  "KeyL",
  "KeyM",
  "KeyN",
  "KeyO",
  "KeyP",
  "KeyQ",
  "KeyR",
  "KeyS",
  "KeyT",
  "KeyU",
  "KeyV",
  "KeyW",
  "KeyX",
  "KeyY",
  "KeyZ",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
  "F13",
  "F14",
  "F15",
  "F16",
  "F17",
  "F18",
  "F19",
  "F20",
  "F21",
  "F22",
  "F23",
  "F24",
] as const;

export function isMacroKeyCodeSupportedForCreation(code: string): boolean {
  return commonMacroKeyCodes.includes(code as typeof commonMacroKeyCodes[number]);
}

export function selectableMacroKeyCodes(currentCode?: string): readonly string[] {
  return currentCode && !isMacroKeyCodeSupportedForCreation(currentCode)
    ? [currentCode, ...commonMacroKeyCodes]
    : commonMacroKeyCodes;
}

/** Shortcut triggers also accept the numpad; Macro key steps do not. */
export const macroTriggerKeyCodes: readonly string[] = Object.freeze([
  ...commonMacroKeyCodes,
  ...NUMPAD_MACRO_KEY_CODES
]);

export function isMacroTriggerKeyCodeSupported(code: string): boolean {
  return macroTriggerKeyCodes.includes(code);
}

export function selectableMacroTriggerKeyCodes(currentCode?: string): readonly string[] {
  return currentCode && !macroTriggerKeyCodes.includes(currentCode)
    ? [currentCode, ...macroTriggerKeyCodes]
    : macroTriggerKeyCodes;
}

const codeLabels: Record<string, string> = {
  NumpadAdd: "Num +",
  NumpadDecimal: "Num .",
  NumpadDivide: "Num /",
  NumpadEnter: "Num Enter",
  NumpadMultiply: "Num *",
  NumpadSubtract: "Num -",
  Backspace: "Backspace",
  Enter: "Enter",
  Equal: "=",
  Backquote: "`",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Backslash: "\\",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Escape: "Esc",
  Minus: "-",
  Space: "Space",
  Tab: "Tab"
};

const macroStepLabelKeys: Record<MacroStep["type"], TranslationKey> = {
  click: "macro.step.click",
  delay: "macro.step.delay",
  drag: "macro.step.drag",
  key: "macro.step.key",
  macro: "macro.step.macro",
  scroll: "macro.step.scroll"
};

function createEmptyMacroFormName(macros: Macro[], t: Translator): string {
  const baseName = t("macros.defaultName");
  const existingNames = new Set(macros.map((macro) => macro.name.toLocaleLowerCase()));

  if (!existingNames.has(baseName.toLocaleLowerCase())) {
    return baseName;
  }

  let index = 2;
  while (existingNames.has(`${baseName} ${index}`.toLocaleLowerCase())) {
    index += 1;
  }

  return `${baseName} ${index}`;
}

export function createEmptyMacroForm(
  macros: Macro[],
  roles: Role[],
  t: Translator,
  requestedRoleIds?: readonly string[]
): MacroFormState {
  const validRoleIds = requestedRoleIds
    ? [...new Set(requestedRoleIds)].filter((roleId) => roles.some((role) => role.id === roleId))
    : undefined;
  const roleIds = requestedRoleIds === undefined || (requestedRoleIds.length > 0 && validRoleIds?.length === 0)
    ? roles[0] ? [roles[0].id] : []
    : validRoleIds ?? [];

  return {
    enabled: true,
    activationMode: "press",
    name: createEmptyMacroFormName(macros, t),
    executionMode: requestedRoleIds?.length ? "selected_roles" : "source_role",
    roleIds: requestedRoleIds?.length ? roleIds : [],
    shortcutSourceScope: { type: requestedRoleIds?.length ? "all_execution_roles" : "all_roles" },
    repeat: { type: "once" },
    steps: [],
    tags: []
  };
}

export function createMacroFormState(macro: Macro): MacroFormState {
  return {
    id: macro.id,
    executionMode: macro.executionMode ?? "selected_roles",
    enabled: macro.enabled,
    activationMode: macro.activationMode ?? "press",
    name: macro.name,
    roleIds: [...macro.roleIds],
    shortcutSourceScope: structuredClone(macro.shortcutSourceScope),
    repeat: macro.repeat.type === "loop" ? { ...macro.repeat } : { type: "once" },
    steps: macro.steps.map((step) => ({
      ...step,
      ...(step.type === "key" && step.modifiers ? { modifiers: [...step.modifiers] } : {})
    })),
    trigger: macro.trigger ? { ...macro.trigger } : undefined,
    tags: [...macro.tags ?? []]
  };
}

export function formatMacroShortcutSourceScope(
  macro: Macro,
  roleById: ReadonlyMap<string, Role>,
  t: Translator
): string {
  if (macro.shortcutSourceScope.type === "all_roles") return t("macroForm.sourceScope.allRoles");
  if (macro.shortcutSourceScope.type === "all_execution_roles") {
    return t("macros.shortcutScope.allExecutionRoles");
  }

  return macro.shortcutSourceScope.roleIds
    .map((roleId) => roleById.get(roleId)?.name ?? t("macros.unknownRole"))
    .join(", ");
}

export function formatMacroCode(code: string): string {
  if (codeLabels[code]) {
    return codeLabels[code];
  }

  if (code.startsWith("Key")) {
    return code.slice(3);
  }

  if (code.startsWith("Digit")) {
    return code.slice(5);
  }

  if (code.startsWith("Numpad")) {
    return `Num ${code.slice(6)}`;
  }

  if (code.startsWith("Arrow")) {
    return code.slice(5);
  }

  return code;
}

export function formatMacroKeyCombination(
  code: string,
  modifiers: readonly MacroKeyModifier[] | undefined,
  t: Translator,
  platform: "linux" | "mac" | "windows" = getMacroDisplayPlatform()
): string {
  const modifierLabels = canonicalizeMacroKeyModifiers(modifiers ?? []).map((modifier) =>
    formatMacroModifierLabel(modifier, t, platform)
  );
  return [...modifierLabels, formatMacroCode(code)].join(" + ");
}

export function formatMacroModifierLabel(
  modifier: MacroKeyModifier,
  t: Translator,
  platform: "linux" | "mac" | "windows" = getMacroDisplayPlatform()
): string {
  switch (modifier) {
    case "primary": {
      const resolved = platform === "mac" ? "⌘" : "Ctrl";
      return t("macroForm.modifier.primary").replace("{value}", resolved);
    }
    case "ctrl":
      return "Ctrl";
    case "alt":
      return platform === "mac" ? "⌥" : "Alt";
    case "shift":
      return platform === "mac" ? "⇧" : "Shift";
    case "meta":
      return platform === "mac" ? "⌘" : platform === "windows" ? "Win" : "Meta";
  }
}

export function formatMacroTriggerButton(
  button: Extract<MacroTrigger, { button: string }>["button"],
  t: Translator
): string {
  switch (button) {
    case "middle": return t("macroForm.mouseButton.middle");
    case "back": return t("macroForm.mouseButton.back");
    case "forward": return t("macroForm.mouseButton.forward");
  }
}

export function formatMacroShortcut(trigger: MacroTrigger | undefined, t: Translator): string {
  if (!trigger) {
    return t("macros.noShortcut");
  }

  // Same platform labels as the editor, so Win+F1 is not listed as Meta+F1.
  const platform = getMacroDisplayPlatform();
  const parts = [
    trigger.ctrl ? formatMacroModifierLabel("ctrl", t, platform) : undefined,
    trigger.alt ? formatMacroModifierLabel("alt", t, platform) : undefined,
    trigger.shift ? formatMacroModifierLabel("shift", t, platform) : undefined,
    trigger.meta ? formatMacroModifierLabel("meta", t, platform) : undefined,
    "button" in trigger ? formatMacroTriggerButton(trigger.button, t) : formatMacroCode(trigger.code)
  ].filter((part): part is string => Boolean(part));

  return parts.join("+");
}

export function formatMacroActivationMode(mode: MacroActivationMode | undefined, t: Translator): string {
  return t(mode === "hold"
    ? "macroForm.activation.hold"
    : "macroForm.activation.press");
}

export function formatMacroRepeat(repeat: MacroRepeat, t: Translator): string {
  if (repeat.type === "once") {
    return t("macros.repeat.once");
  }

  const parts = [repeat.intervalMs === 0
    ? t("macros.repeat.loopImmediate")
    : t("macros.repeat.loop").replace("{ms}", String(repeat.intervalMs))];
  if (repeat.maxIterations !== undefined) {
    parts.push(t("macros.repeat.maxIterations").replace("{count}", String(repeat.maxIterations)));
  }
  if (repeat.maxDurationMs !== undefined) {
    parts.push(t("macros.repeat.maxDuration").replace(
      "{duration}",
      formatMacroLimitDuration(repeat.maxDurationMs, t)
    ));
  }
  return parts.join(" · ");
}

function formatMacroLimitDuration(durationMs: number, t: Translator): string {
  return durationMs % 60_000 === 0
    ? t("macroForm.minutesValue").replace("{value}", String(durationMs / 60_000))
    : t("macroForm.intervalSeconds").replace("{value}", String(durationMs / 1_000));
}

export function summarizeMacroSteps(
  steps: MacroStep[],
  t: Translator,
  macroNameById?: ReadonlyMap<string, string>
): string {
  if (steps.length === 0) {
    return t("macros.steps.empty");
  }

  const summary = steps.slice(0, 4).map((step) => formatMacroStep(step, t, macroNameById));

  if (steps.length > summary.length) {
    summary.push(t("macros.steps.more").replace("{count}", String(steps.length - summary.length)));
  }

  return summary.join(" > ");
}

export function formatMacroStep(
  step: MacroStep,
  t: Translator,
  macroNameById?: ReadonlyMap<string, string>
): string {
  const summary = formatEnabledMacroStep(step, t, macroNameById);
  return step.disabled ? t("macros.steps.disabled").replace("{step}", () => summary) : summary;
}

function formatEnabledMacroStep(
  step: MacroStep,
  t: Translator,
  macroNameById?: ReadonlyMap<string, string>
): string {
  switch (step.type) {
    case "key":
      if (step.action === "hold_until_stop") {
        return `${t("macro.step.hold")}:${formatMacroKeyCombination(step.code, step.modifiers, t)}`;
      }
      if (step.action === "hold_for_duration") {
        const duration = formatMacroIntervalPreset(step.durationMs ?? 0, t);
        return `${t("macro.step.timedHold").replace("{duration}", duration)}:${formatMacroKeyCombination(step.code, step.modifiers, t)}`;
      }
      return `${t(macroStepLabelKeys.key)}:${formatMacroKeyCombination(step.code, step.modifiers, t)}`;
    case "click":
      if (step.unit === "px") {
        return `${t(macroStepLabelKeys.click)}:X ${step.xPx}px, Y ${step.yPx}px · ${t("macroForm.clickUnit.legacyCssPx")}`;
      }
      return step.unit === "reference-px"
        ? `${t(macroStepLabelKeys.click)}:X ${step.xReferencePx}px, Y ${step.yReferencePx}px`
        : `${t(macroStepLabelKeys.click)}:X ${step.xPercent}%, Y ${step.yPercent}%`;
    case "scroll":
      return `${t(macroStepLabelKeys.scroll)}:X ${step.deltaX}px, Y ${step.deltaY}px`;
    case "drag": {
      const { unit, x, y } = readMacroStepPosition(step);
      const suffix = unit === "percent" ? "%" : "px";
      return `${t(macroStepLabelKeys.drag)}:${x}${suffix}, ${y}${suffix} → ${step.toX}${suffix}, ${step.toY}${suffix}`;
    }
    case "delay":
      return `${t(macroStepLabelKeys.delay)}:${step.ms}ms`;
    case "macro":
      return `${t(step.callMode === "trigger" ? "macro.step.trigger" : macroStepLabelKeys.macro)}:${macroNameById?.get(step.macroId) ?? t("macros.unknownMacro")}`;
  }
}

export function createMacroRunKey(roleId: string, macroId: string): string {
  return `${roleId}:${macroId}`;
}

export function getMacroPartialStartCounts(
  macro: Macro | undefined,
  startedStatuses: MacroRunStatus[]
): { skippedCount: number; startedCount: number } | undefined {
  const startedCount = startedStatuses.length;
  const skippedCount = Math.max(0, (macro?.roleIds.length ?? startedCount) - startedCount);

  return skippedCount > 0 ? { skippedCount, startedCount } : undefined;
}

export function createClientId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `macro-step-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function isPureModifierCode(code: string): boolean {
  return isMacroModifierCode(code);
}

/** Escape without modifiers ends a key recorder instead of being recorded. */
export function isBareEscape(event: Pick<KeyboardEvent, "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">): boolean {
  return event.code === "Escape" && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey;
}

function getMacroDisplayPlatform(): "linux" | "mac" | "windows" {
  if (typeof document === "undefined") return "linux";
  const platform = document.documentElement.dataset.platform;
  return platform === "mac" || platform === "windows" ? platform : "linux";
}
