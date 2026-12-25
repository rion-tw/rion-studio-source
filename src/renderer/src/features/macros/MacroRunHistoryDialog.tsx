import { type JSX, useEffect, useState } from "react";

import { AppDialog } from "../../components/AppDialog";
import { Badge } from "../../components/ui/badge";
import { translateErrorMessage, type Translator } from "../../i18n";
import type { MacroRun, MacroRunStatus, Role } from "../../../../shared/types";
import { formatMacroRunDuration } from "./macroUtils";

interface MacroRunHistoryDialogProps {
  isOpen: boolean;
  macroStatuses: readonly MacroRunStatus[];
  onClose: () => void;
  onError: (error: unknown) => void;
  roles: readonly Role[];
  t: Translator;
}

const OUTCOME_VARIANT: Record<MacroRun["outcome"], "destructive" | "muted" | "success" | "warning"> = {
  completed: "success",
  failed: "destructive",
  restarted: "warning",
  stopped: "muted"
};

export function MacroRunHistoryDialog({
  isOpen,
  macroStatuses,
  onClose,
  onError,
  roles,
  t
}: MacroRunHistoryDialogProps): JSX.Element {
  const [runs, setRuns] = useState<MacroRun[] | null>(null);
  // A run only enters the history when it stops being active, so the set of
  // known runs (not each round's progress) decides when to read again.
  const activeRunKey = macroStatuses
    .map((status) => `${status.macroId}|${status.roleId}|${status.startedAt}|${status.state}`)
    .sort()
    .join("\n");

  useEffect(() => {
    if (!isOpen) return;
    let isCurrent = true;
    window.rionStudio.listMacroRuns().then(
      (next) => { if (isCurrent) setRuns(next); },
      (error: unknown) => { if (isCurrent) onError(error); }
    );
    return () => { isCurrent = false; };
  }, [activeRunKey, isOpen, onError]);

  const roleNameById = new Map(roles.map((role) => [role.id, role.name]));
  const roleName = (id: string): string => roleNameById.get(id) ?? t("macros.unknownRole");

  return (
    <AppDialog
      className="w-[min(760px,calc(100vw-2rem))]"
      isOpen={isOpen}
      title={t("macroRuns.title")}
      description={t("macroRuns.description")}
      onClose={onClose}
      footer={(
        <button type="button" className="glass-control h-[var(--control-height)] rounded-sm px-3 text-control" onClick={onClose}>
          {t("macroShare.close")}
        </button>
      )}
    >
      {runs && runs.length > 0 ? (
        <ul className="grid max-h-[60vh] gap-2 overflow-auto" data-macro-run-history>
          {runs.map((run) => (
            <li key={run.id} className="glass-control grid gap-1 rounded-md p-3" data-macro-run-outcome={run.outcome}>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="min-w-0 truncate text-body font-semibold">{run.macroName}</span>
                <Badge variant={OUTCOME_VARIANT[run.outcome]}>{t(`macroRuns.outcome.${run.outcome}`)}</Badge>
                {run.trial ? <Badge variant="outline">{t("macroRuns.trial")}</Badge> : null}
                <time className="ml-auto text-caption tabular-nums text-muted-foreground" dateTime={run.startedAt}>
                  {new Date(run.startedAt).toLocaleString()}
                </time>
              </div>
              <p className="text-caption text-muted-foreground">
                {[
                  run.roleIds.map(roleName).join(", "),
                  t("macroRuns.rounds").replace("{count}", String(run.iterations)),
                  formatMacroRunDuration(Date.parse(run.endedAt) - Date.parse(run.startedAt), t)
                ].join(" · ")}
              </p>
              {run.outcome === "failed" ? (
                <p className="break-words text-caption font-medium text-destructive">
                  {run.failedRoleId ? `${roleName(run.failedRoleId)}: ` : ""}
                  {run.error ? translateErrorMessage(run.error, t) : t("macros.status.failed")}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="glass-control rounded-md border border-dashed border-border/60 p-6 text-center text-control text-muted-foreground">
          {t(runs ? "macroRuns.empty" : "macroRuns.loading")}
        </p>
      )}
    </AppDialog>
  );
}
