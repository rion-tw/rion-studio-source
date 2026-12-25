import { type ClipboardEvent, type JSX, useEffect, useRef } from "react";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import type { Translator } from "../../i18n";
import {
  convertMacroCoordinateToOffset,
  findNearestMacroClickAnchor,
  MACRO_CLICK_ANCHORS,
  type MacroCoordinateMeasurement,
  parseMacroCoordinateClipboard
} from "../../../../shared/macroCoordinates";
import type { MacroClickAnchor, MacroClickUnit, MacroMouseButton, MacroStep } from "../../../../shared/types";

import { AffixedInput } from "./MacroEditorControls";
import { convertPastedDragEnd, moveMacroOffset, readMacroStepPosition, writeMacroStepPosition,
  type MacroOffset, type MacroStepPosition, type PositionedMacroStep } from "./macroStepPosition";

function macroClickAnchorLabel(anchor: MacroClickAnchor, t: Translator): string {
  switch (anchor) {
    case "top-left": return t("macroForm.clickAnchor.topLeft");
    case "top-center": return t("macroForm.clickAnchor.topCenter");
    case "top-right": return t("macroForm.clickAnchor.topRight");
    case "center-left": return t("macroForm.clickAnchor.centerLeft");
    case "center": return t("macroForm.clickAnchor.center");
    case "center-right": return t("macroForm.clickAnchor.centerRight");
    case "bottom-left": return t("macroForm.clickAnchor.bottomLeft");
    case "bottom-center": return t("macroForm.clickAnchor.bottomCenter");
    case "bottom-right": return t("macroForm.clickAnchor.bottomRight");
  }
}

export function MacroMouseButtonSelect({
  disabled,
  onChange,
  t,
  value
}: {
  disabled: boolean;
  onChange: (button: MacroMouseButton | undefined) => void;
  t: Translator;
  value: MacroMouseButton | undefined;
}): JSX.Element {
  return (
    <Select
      disabled={disabled}
      value={value ?? "left"}
      onValueChange={(button) => onChange(button === "left" ? undefined : button as MacroMouseButton)}
    >
      <SelectTrigger aria-label={t("macroForm.mouseButton")} className="w-fit shrink-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="left">{t("macroForm.mouseButton.left")}</SelectItem>
        <SelectItem value="middle">{t("macroForm.mouseButton.middle")}</SelectItem>
        <SelectItem value="right">{t("macroForm.mouseButton.right")}</SelectItem>
      </SelectContent>
    </Select>
  );
}

function MacroOffsetInput({
  disabled,
  label,
  onChange,
  onPaste,
  unit,
  value
}: {
  disabled: boolean;
  label: string;
  onChange: (value: number) => void;
  onPaste?: (event: ClipboardEvent<HTMLInputElement>) => void;
  unit: MacroClickUnit;
  value: number;
}): JSX.Element {
  const isPixel = unit !== "percent";
  return (
    <AffixedInput
      aria-label={label}
      disabled={disabled}
      max={isPixel ? Number.MAX_SAFE_INTEGER : 100}
      min={isPixel ? Number.MIN_SAFE_INTEGER : -100}
      prefix={label}
      suffix={isPixel ? "px" : "%"}
      step={isPixel ? 1 : 0.01}
      value={value}
      widthClassName="w-full max-w-36 shrink-0"
      onChange={onChange}
      onPaste={onPaste}
    />
  );
}

export function MacroPositionFields({
  isSaving,
  onUpdate,
  step,
  t
}: {
  isSaving: boolean;
  onUpdate: (step: MacroStep) => void;
  step: PositionedMacroStep;
  t: Translator;
}): JSX.Element {
  const pastedRef = useRef<{ end?: MacroCoordinateMeasurement; start?: MacroCoordinateMeasurement }>({});
  const position = readMacroStepPosition(step);
  const { anchor, unit, x, y } = position;
  const end = step.type === "drag" ? { x: step.toX, y: step.toY } : undefined;

  useEffect(() => {
    pastedRef.current = {};
  }, [step.id, step.type]);

  function update(next: Partial<MacroStepPosition>, nextEnd = end): void {
    const updated = writeMacroStepPosition(step, { ...position, ...next });
    onUpdate(updated.type === "drag" && nextEnd
      ? { ...updated, toX: nextEnd.x, toY: nextEnd.y }
      : updated);
  }

  /** A paste stops counting once the point it set was edited or undone. */
  function pastedAt(
    measurement: MacroCoordinateMeasurement | undefined,
    offset: MacroOffset | undefined
  ): MacroCoordinateMeasurement | undefined {
    const pasted = measurement && convertMacroCoordinateToOffset(measurement, anchor, unit);
    return offset && pasted?.x === offset.x && pasted.y === offset.y ? measurement : undefined;
  }

  function changeAnchor(nextAnchor: MacroClickAnchor): void {
    const start = pastedAt(pastedRef.current.start, position);
    const pastedEnd = pastedAt(pastedRef.current.end, end);
    const next = { anchor: nextAnchor, unit };
    const reference = start ?? pastedEnd;
    const offset = reference && moveMacroOffset(position, position, next, reference, start);
    const nextEnd = reference && end && moveMacroOffset(end, position, next, reference, pastedEnd);
    // Without a page size the numbers stay, so both drag points shift together.
    if (!offset || (end && !nextEnd)) update({ anchor: nextAnchor });
    else update({ anchor: nextAnchor, ...offset }, nextEnd);
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>): void {
    const measurement = parseMacroCoordinateClipboard(event.clipboardData.getData("text"));
    if (!measurement) return;
    const pastedUnit: MacroClickUnit = measurement.xReferencePx !== undefined &&
      measurement.yReferencePx !== undefined
      ? "reference-px"
      : unit;
    const nextAnchor = measurement.anchor ?? findNearestMacroClickAnchor(measurement) ?? anchor;
    const offset = convertMacroCoordinateToOffset(measurement, nextAnchor, pastedUnit);
    if (!offset) return;
    const next = { anchor: nextAnchor, unit: pastedUnit };
    const nextEnd = end &&
      moveMacroOffset(end, position, next, measurement, pastedAt(pastedRef.current.end, end));
    if (end && !nextEnd) return;
    event.preventDefault();
    pastedRef.current.start = measurement;
    update({ ...next, ...offset }, nextEnd);
  }

  function handleEndPaste(event: ClipboardEvent<HTMLInputElement>): void {
    const text = event.clipboardData.getData("text");
    const pastedEnd = convertPastedDragEnd(text, position);
    if (!pastedEnd) return;
    event.preventDefault();
    pastedRef.current.end = parseMacroCoordinateClipboard(text);
    update({}, pastedEnd);
  }

  return (
    <>
      <Select
        disabled={isSaving}
        value={unit}
        onValueChange={(nextUnit) => update({ unit: nextUnit as MacroClickUnit })}
      >
        <SelectTrigger aria-label={t("macroForm.clickUnit")} className="w-fit shrink-0"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="percent">%</SelectItem>
          <SelectItem value="reference-px">{t("macroForm.clickUnit.referencePx")}</SelectItem>
          {unit === "px" ? (
            <SelectItem value="px">{t("macroForm.clickUnit.legacyCssPx")}</SelectItem>
          ) : null}
        </SelectContent>
      </Select>
      <Select
        disabled={isSaving}
        value={anchor}
        onValueChange={(value) => changeAnchor(value as MacroClickAnchor)}
      >
        <SelectTrigger aria-label={t("macroForm.clickAnchor")} className="w-fit shrink-0"><SelectValue /></SelectTrigger>
        <SelectContent>
          {MACRO_CLICK_ANCHORS.map((option) => (
            <SelectItem key={option} value={option}>{macroClickAnchorLabel(option, t)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <MacroOffsetInput
        disabled={isSaving}
        label={t("macroForm.clickXOffset")}
        unit={unit}
        value={x}
        onChange={(value) => update({ x: value })}
        onPaste={handlePaste}
      />
      <MacroOffsetInput
        disabled={isSaving}
        label={t("macroForm.clickYOffset")}
        unit={unit}
        value={y}
        onChange={(value) => update({ y: value })}
        onPaste={handlePaste}
      />
      {end ? (
        <>
          <MacroOffsetInput
            disabled={isSaving}
            label={t("macroForm.dragToX")}
            unit={unit}
            value={end.x}
            onChange={(value) => update({}, { ...end, x: value })}
            onPaste={handleEndPaste}
          />
          <MacroOffsetInput
            disabled={isSaving}
            label={t("macroForm.dragToY")}
            unit={unit}
            value={end.y}
            onChange={(value) => update({}, { ...end, y: value })}
            onPaste={handleEndPaste}
          />
        </>
      ) : null}
    </>
  );
}
