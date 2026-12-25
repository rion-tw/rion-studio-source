import {
  convertMacroCoordinateToOffset,
  convertMacroOffset,
  DEFAULT_MACRO_CLICK_ANCHOR,
  type MacroCoordinateMeasurement,
  parseMacroCoordinateClipboard
} from "../../../../shared/macroCoordinates";
import type { MacroClickAnchor, MacroClickUnit, MacroStep } from "../../../../shared/types";

/** Steps that act on one anchored point of the game page. */
export type PositionedMacroStep = Extract<MacroStep, { type: "click" | "scroll" | "drag" }>;

export interface MacroStepPosition {
  anchor: MacroClickAnchor;
  unit: MacroClickUnit;
  x: number;
  y: number;
}

export function isPositionedMacroStep(step: MacroStep): step is PositionedMacroStep {
  return step.type === "click" || step.type === "scroll" || step.type === "drag";
}

export function readMacroStepPosition(step: PositionedMacroStep): MacroStepPosition {
  const anchor = step.anchor ?? DEFAULT_MACRO_CLICK_ANCHOR;
  if (step.unit === "px") return { anchor, unit: "px", x: step.xPx, y: step.yPx };
  if (step.unit === "reference-px") {
    return { anchor, unit: "reference-px", x: step.xReferencePx, y: step.yReferencePx };
  }
  return { anchor, unit: "percent", x: step.xPercent, y: step.yPercent };
}

const POSITION_KEYS = new Set([
  "anchor", "unit", "xPercent", "yPercent", "xPx", "yPx", "xReferencePx", "yReferencePx"
]);

/** Replaces only the position, so every other field of the step survives. */
export function writeMacroStepPosition(
  step: PositionedMacroStep,
  { anchor, unit, x, y }: MacroStepPosition
): PositionedMacroStep {
  const rest = Object.fromEntries(
    Object.entries(step).filter(([key]) => !POSITION_KEYS.has(key))
  );
  return {
    ...rest,
    ...(anchor === DEFAULT_MACRO_CLICK_ANCHOR ? {} : { anchor }),
    ...(unit === "px"
      ? { unit, xPx: x, yPx: y }
      : unit === "reference-px"
        ? { unit, xReferencePx: x, yReferencePx: y }
        : { xPercent: x, yPercent: y })
  } as PositionedMacroStep;
}

export type MacroOffset = Pick<MacroStepPosition, "x" | "y">;
type MacroOffsetSpace = Pick<MacroStepPosition, "anchor" | "unit">;

/**
 * Keeps a point where it is on the page while its anchor or unit changes. Its
 * own pasted measurement is exact; `reference` gives the page size otherwise.
 */
export function moveMacroOffset(
  offset: MacroOffset,
  from: MacroOffsetSpace,
  to: MacroOffsetSpace,
  reference: MacroCoordinateMeasurement,
  pasted?: MacroCoordinateMeasurement
): MacroOffset | undefined {
  return (pasted && convertMacroCoordinateToOffset(pasted, to.anchor, to.unit)) ??
    convertMacroOffset(offset, from, to, reference);
}

/** The drag end uses the start's unit and anchor, so a paste is converted to them. */
export function convertPastedDragEnd(
  text: string,
  { anchor, unit }: MacroOffsetSpace
): MacroOffset | undefined {
  const measurement = parseMacroCoordinateClipboard(text);
  return measurement ? convertMacroCoordinateToOffset(measurement, anchor, unit) : undefined;
}
