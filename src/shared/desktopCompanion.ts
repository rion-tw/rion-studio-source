import type { DesktopPreferencesRecord } from "./generated";

/** The operating system owns this value; Rion Studio only reads and requests it. */
export type LoginItemState = "unavailable" | "off" | "on" | "requires-approval";

export interface DesktopCompanionStatus {
  readonly preferences: DesktopPreferencesRecord;
  /** False while a saved shortcut could not be registered with the system. */
  readonly windowToggleShortcutActive: boolean;
  readonly loginItem: LoginItemState;
}

export interface ProcessUsage {
  /** Share of the whole computer, 0–100. */
  readonly cpuPercent: number;
  readonly memoryBytes: number;
}

export interface ResourceUsageSnapshot {
  readonly roles: readonly Readonly<ProcessUsage & { roleId: string }>[];
  /** Every role draws through one shared graphics process. */
  readonly graphics: ProcessUsage;
  readonly total: ProcessUsage;
}

export const BREAK_REMINDER_MINUTE_OPTIONS = [30, 60, 90, 120, 180] as const;

const MODIFIERS = ["Command", "Control", "Alt", "Shift", "Super"] as const;
type AcceleratorModifier = typeof MODIFIERS[number];
const FUNCTION_KEY = /^F(?:[1-9]|1[0-9]|2[0-4])$/u;
const KEY = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Up|Down|Left|Right)$/u;

interface AcceleratorKeyEvent {
  readonly altKey: boolean;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

function acceleratorKey(code: string): string | null {
  const letter = /^Key([A-Z])$/u.exec(code) ?? /^Digit([0-9])$/u.exec(code);
  const key = letter ? letter[1]! : code.replace(/^Arrow/u, "");
  return KEY.test(key) ? key : null;
}

/**
 * A system-wide shortcut takes its chord away from every other app, so common
 * one-modifier chords such as Copy or Quit are never assignable.
 */
export function isAssignableWindowToggleShortcut(accelerator: string): boolean {
  const parts = accelerator.split("+");
  const key = parts.pop() ?? "";
  const modifiers = new Set(parts);
  if (!KEY.test(key) || modifiers.size !== parts.length ||
      parts.some((part) => !MODIFIERS.includes(part as AcceleratorModifier))) return false;
  const primary = parts.filter((part) => part !== "Shift").length;
  return primary > 0 && (parts.length >= 2 || FUNCTION_KEY.test(key));
}

/** Null while the pressed chord is incomplete or not assignable. */
export function windowToggleShortcutFromKeyEvent(
  event: AcceleratorKeyEvent,
  platform: string
): string | null {
  const key = acceleratorKey(event.code);
  if (!key) return null;
  const accelerator = [
    ...(event.metaKey ? [platform === "darwin" ? "Command" : "Super"] : []),
    ...(event.ctrlKey ? ["Control"] : []),
    ...(event.altKey ? ["Alt"] : []),
    ...(event.shiftKey ? ["Shift"] : []),
    key
  ].join("+");
  return isAssignableWindowToggleShortcut(accelerator) ? accelerator : null;
}

const MAC_SYMBOLS: Readonly<Record<string, string>> = {
  Command: "⌘", Control: "⌃", Alt: "⌥", Shift: "⇧"
};
const WINDOWS_NAMES: Readonly<Record<string, string>> = { Control: "Ctrl", Super: "Win" };
const ARROWS: Readonly<Record<string, string>> = { Up: "↑", Down: "↓", Left: "←", Right: "→" };

export function formatWindowToggleShortcut(accelerator: string, platform: string): string {
  const parts = accelerator.split("+").map((part) => ARROWS[part] ??
    (platform === "darwin" ? MAC_SYMBOLS[part] : WINDOWS_NAMES[part]) ?? part);
  return parts.join(platform === "darwin" ? "" : "+");
}
