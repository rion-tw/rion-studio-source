import type { JSX } from "react";

import { Switch } from "../../components/ui/switch";
import type { Translator } from "../../i18n";
import { MACRO_LOOP_MAX_ITERATIONS } from "../../../../shared/macroSettings";
import type { MacroRepeat } from "../../../../shared/types";
import {
  AffixedInput,
  fromDisplayTime,
  getTimeUnitMax,
  toDisplayTime
} from "./MacroEditorControls";

type LoopRepeat = Extract<MacroRepeat, { type: "loop" }>;

const DEFAULT_LIMIT_ITERATIONS = 10;
const DEFAULT_LIMIT_DURATION_MS = 10 * 60_000;

export function MacroLoopLimitFields({
  disabled,
  onChange,
  repeat,
  t
}: {
  disabled: boolean;
  onChange: (repeat: LoopRepeat) => void;
  repeat: LoopRepeat;
  t: Translator;
}): JSX.Element {
  const { maxDurationMs, maxIterations } = repeat;
  return (
    <div className="grid gap-2 border-t border-border/50 pt-2" data-macro-loop-limits>
      <LimitRow
        checked={maxIterations !== undefined}
        disabled={disabled}
        label={t("macroForm.loopLimitIterations")}
        onCheckedChange={(checked) =>
          onChange({ ...repeat, maxIterations: checked ? DEFAULT_LIMIT_ITERATIONS : undefined })}
      >
        {maxIterations === undefined ? null : (
          <AffixedInput
            aria-label={t("macroForm.loopLimitIterationsValue")}
            disabled={disabled}
            max={MACRO_LOOP_MAX_ITERATIONS}
            min={1}
            step={1}
            suffix={t("macroForm.loopLimitIterationsUnit")}
            value={maxIterations}
            widthClassName="w-full"
            onChange={(value) => onChange({ ...repeat, maxIterations: Math.round(value) })}
          />
        )}
      </LimitRow>
      <LimitRow
        checked={maxDurationMs !== undefined}
        disabled={disabled}
        label={t("macroForm.loopLimitDuration")}
        onCheckedChange={(checked) =>
          onChange({ ...repeat, maxDurationMs: checked ? DEFAULT_LIMIT_DURATION_MS : undefined })}
      >
        {maxDurationMs === undefined ? null : (
          <AffixedInput
            aria-label={t("macroForm.loopLimitDurationValue")}
            disabled={disabled}
            max={getTimeUnitMax("min")}
            min={0}
            step={1}
            suffix={t("macroForm.minutes")}
            value={toDisplayTime(maxDurationMs, "min")}
            widthClassName="w-full"
            onChange={(value) => onChange({ ...repeat, maxDurationMs: fromDisplayTime(value, "min") })}
          />
        )}
      </LimitRow>
      {maxIterations !== undefined || maxDurationMs !== undefined ? (
        <p className="text-caption text-muted-foreground">{t("macroForm.loopLimitHint")}</p>
      ) : null}
    </div>
  );
}

function LimitRow({
  checked,
  children,
  disabled,
  label,
  onCheckedChange
}: {
  checked: boolean;
  children: JSX.Element | null;
  disabled: boolean;
  label: string;
  onCheckedChange: (checked: boolean) => void;
}): JSX.Element {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-control text-foreground">{label}</span>
        <Switch aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
      </div>
      {children}
    </div>
  );
}
