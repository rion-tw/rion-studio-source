import { FlaskConical, Redo2, Square, Undo2 } from "lucide-react";
import type { JSX } from "react";

import { Button } from "../../components/ui/button";
import type { Translator } from "../../i18n";

export interface MacroTrialControl {
  /** The last trial's own failure, already translated. */
  error?: string;
  isRunning: boolean;
  isStarting: boolean;
  onStart: () => void;
  onStop: () => void;
}

export function MacroStepToolbar({
  canRedo,
  canTry,
  canUndo,
  isSaving,
  onRedo,
  onUndo,
  t,
  trial
}: {
  canRedo: boolean;
  canTry: boolean;
  canUndo: boolean;
  isSaving: boolean;
  onRedo: () => void;
  onUndo: () => void;
  t: Translator;
  trial?: MacroTrialControl;
}): JSX.Element {
  return (
    <div className="grid gap-2 border-b border-border/50 pb-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="icon" aria-label={t("macroForm.undo")} title={t("macroForm.undo")}
          disabled={isSaving || !canUndo} onClick={onUndo}>
          <Undo2 size={14} />
        </Button>
        <Button type="button" variant="outline" size="icon" aria-label={t("macroForm.redo")} title={t("macroForm.redo")}
          disabled={isSaving || !canRedo} onClick={onRedo}>
          <Redo2 size={14} />
        </Button>
        {trial ? (
          <>
            <p className="ml-auto text-caption text-muted-foreground">{t("macroForm.trial.hint")}</p>
            {trial.isRunning ? (
              <Button type="button" variant="outline" data-macro-trial="stop" onClick={trial.onStop}>
                <Square size={14} fill="currentColor" />
                {t("macroForm.trial.stop")}
              </Button>
            ) : (
              <Button type="button" variant="outline" data-macro-trial="start"
                disabled={isSaving || !canTry || trial.isStarting} onClick={trial.onStart}>
                <FlaskConical size={14} />
                {t("macroForm.trial.start")}
              </Button>
            )}
          </>
        ) : null}
      </div>
      {trial?.error ? (
        <p className="break-words text-caption font-semibold text-destructive" role="status">{trial.error}</p>
      ) : null}
    </div>
  );
}
