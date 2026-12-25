import type { CreateMacroInput, Macro, MacroRepeat, MacroStep } from "../../../../shared/types";
import { readMacroStepPosition, type PositionedMacroStep } from "./macroStepPosition";

const SHARE_PREFIX = "RIONMACRO1:";
/** A longer paste is not a share code; Core still validates every field. */
const MAX_SHARE_CODE_LENGTH = 1_000_000;
const MAX_SHARED_MACROS = 50;

/** Call steps name an earlier entry by index, so ids never leave this device. */
interface SharedMacro {
  name: string;
  repeat: MacroRepeat;
  sourceRole?: true;
  steps: MacroStep[];
  tags?: string[];
}

export interface SharedMacroBundle {
  /** Called Macros first; the shared Macro is last. */
  macros: SharedMacro[];
}

/** Roles, shortcuts and ids stay out of the code: they only mean something here. */
export function createMacroShareCode(macro: Macro, macros: readonly Macro[]): string {
  const byId = new Map(macros.map((candidate) => [candidate.id, candidate]));
  const indexById = new Map<string, number>();
  const shared: SharedMacro[] = [];
  const visiting = new Set<string>();

  function visit(current: Macro): void {
    if (indexById.has(current.id) || visiting.has(current.id)) return;
    visiting.add(current.id);
    for (const step of current.steps) {
      const called = step.type === "macro" ? byId.get(step.macroId) : undefined;
      if (called) visit(called);
    }
    indexById.set(current.id, shared.length);
    shared.push({
      name: current.name,
      repeat: current.repeat,
      ...(current.executionMode === "source_role" ? { sourceRole: true as const } : {}),
      steps: current.steps.flatMap((step): MacroStep[] => {
        if (step.type !== "macro") return [step];
        const index = indexById.get(step.macroId);
        return index === undefined ? [] : [{ ...step, macroId: String(index) }];
      }),
      ...(current.tags?.length ? { tags: [...current.tags] } : {})
    });
  }

  visit(macro);
  return `${SHARE_PREFIX}${encodeBase64Url(JSON.stringify({ macros: shared }))}`;
}

export function parseMacroShareCode(value: string): SharedMacroBundle | undefined {
  const code = value.replace(/\s+/gu, "");
  if (!code.startsWith(SHARE_PREFIX) || code.length > MAX_SHARE_CODE_LENGTH) return undefined;
  let document: unknown;
  try {
    document = JSON.parse(decodeBase64Url(code.slice(SHARE_PREFIX.length)));
  } catch {
    return undefined;
  }
  if (!isRecord(document) || !Array.isArray(document.macros)) return undefined;
  const macros: unknown[] = document.macros;
  return macros.length > 0 && macros.length <= MAX_SHARED_MACROS && macros.every(isSharedMacro)
    ? { macros }
    : undefined;
}

/** `ids` are the Macros already created for earlier entries of the bundle. */
export function sharedMacroCreateInput(
  shared: SharedMacro,
  { ids, name, roleIds }: { ids: readonly string[]; name: string; roleIds: readonly string[] }
): CreateMacroInput {
  return {
    executionMode: shared.sourceRole ? "source_role" : "selected_roles",
    name,
    repeat: shared.repeat,
    roleIds: shared.sourceRole ? [] : [...roleIds],
    shortcutSourceScope: { type: shared.sourceRole ? "all_roles" : "all_execution_roles" },
    steps: shared.steps.map((step) =>
      step.type === "macro" ? { ...step, macroId: ids[Number(step.macroId)] ?? "" } : step),
    ...(shared.tags ? { tags: shared.tags } : {}),
    trigger: null
  };
}

function isSharedMacro(value: unknown, index: number): value is SharedMacro {
  return isRecord(value) &&
    typeof value.name === "string" && value.name.trim() !== "" &&
    isRecord(value.repeat) && (value.repeat.type === "once" ||
      value.repeat.type === "loop" && isNumber(value.repeat.intervalMs) &&
      isOptionalNumber(value.repeat.maxIterations) && isOptionalNumber(value.repeat.maxDurationMs)) &&
    Array.isArray(value.steps) && value.steps.length > 0 &&
    value.steps.every((step) => isRecord(step) && isPreviewableStep(step, index));
}

/** Only what the preview reads; creation runs Core's full step validation. */
function isPreviewableStep(step: Record<string, unknown>, index: number): boolean {
  switch (step.type) {
    case "key": return typeof step.code === "string" && isOptionalNumber(step.durationMs) &&
      (step.modifiers === undefined || isStringArray(step.modifiers));
    case "macro": return isEarlierIndex(step.macroId, index);
    case "click": return hasNumericPosition(step);
    case "delay": return isNumber(step.ms);
    case "drag": return hasNumericPosition(step) && isNumber(step.toX) && isNumber(step.toY);
    case "scroll": return isNumber(step.deltaX) && isNumber(step.deltaY);
    default: return false;
  }
}

function hasNumericPosition(step: Record<string, unknown>): boolean {
  const { x, y } = readMacroStepPosition(step as unknown as PositionedMacroStep);
  return isNumber(x) && isNumber(y);
}

function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

function isOptionalNumber(value: unknown): boolean {
  return value === undefined || isNumber(value);
}

function isStringArray(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isEarlierIndex(value: unknown, index: number): boolean {
  return typeof value === "string" && /^\d+$/u.test(value) && Number(value) < index;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function encodeBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

function decodeBase64Url(value: string): string {
  const binary = atob(value.replace(/-/gu, "+").replace(/_/gu, "/"));
  return new TextDecoder("utf-8", { fatal: true })
    .decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
}
