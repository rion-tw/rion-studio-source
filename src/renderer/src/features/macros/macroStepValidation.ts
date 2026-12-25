import type { Translator } from "../../i18n";
import { isValidMacroClickOffset } from "../../../../shared/macroCoordinates";
import {
  isValidMacroKeyHoldDuration,
  MACRO_DELAY_MAX_MS,
  MACRO_DRAG_DURATION_MAX_MS,
  MACRO_DRAG_DURATION_MIN_MS,
  MACRO_SCROLL_MAX_DELTA
} from "../../../../shared/macroSettings";
import type { MacroStep } from "../../../../shared/types";
import { isPositionedMacroStep, readMacroStepPosition } from "./macroStepPosition";
import { isValidMacroInterval } from "./macroUtils";

/**
 * Mirrors the values Core rejects on save. The number inputs' min and max do
 * not stop typed values, and a disabled step is still stored, so it counts too.
 */
export function findMacroStepError(steps: readonly MacroStep[], t: Translator): string | undefined {
  if (steps.length > 0 && steps.every((step) => step.disabled)) {
    return t("macroForm.saveHint.allStepsDisabled");
  }
  if (steps.some((step) => step.type === "key" && (step.action === "hold_for_duration"
    ? !isValidMacroKeyHoldDuration(step.durationMs ?? Number.NaN)
    : step.durationMs !== undefined))) {
    return t("macroForm.saveHint.invalidHoldDuration");
  }
  if (steps.some((step) => step.type === "delay" && !isValidMacroInterval(step.ms))) {
    return t("macroForm.saveHint.invalidInterval")
      .replace("{max}", MACRO_DELAY_MAX_MS.toLocaleString("en-US"));
  }
  if (steps.some((step) => isPositionedMacroStep(step) && !hasValidOffsets(step))) {
    return t("macroForm.saveHint.invalidClickOffset");
  }
  if (steps.some((step) => step.type === "scroll" && !(
    isScrollDelta(step.deltaX) && isScrollDelta(step.deltaY) && (step.deltaX !== 0 || step.deltaY !== 0)
  ))) {
    return t("macroForm.saveHint.invalidScroll");
  }
  if (steps.some((step) => step.type === "drag" && !(
    Number.isInteger(step.durationMs) &&
    step.durationMs >= MACRO_DRAG_DURATION_MIN_MS && step.durationMs <= MACRO_DRAG_DURATION_MAX_MS
  ))) {
    return t("macroForm.saveHint.invalidDrag")
      .replace("{max}", MACRO_DRAG_DURATION_MAX_MS.toLocaleString("en-US"));
  }
  return undefined;
}

function isScrollDelta(value: number): boolean {
  return Number.isInteger(value) && Math.abs(value) <= MACRO_SCROLL_MAX_DELTA;
}

function hasValidOffsets(step: Extract<MacroStep, { type: "click" | "scroll" | "drag" }>): boolean {
  const { unit, x, y } = readMacroStepPosition(step);
  return [x, y, ...(step.type === "drag" ? [step.toX, step.toY] : [])]
    .every((value) => isValidMacroClickOffset(value, unit));
}
