import { type JSX, useEffect, useState } from "react";

import type { PlayTimeSummaryRecord } from "../../../../shared/generated";
import type { Role } from "../../../../shared/types";
import { AppDialog } from "../../components/AppDialog";
import { Button } from "../../components/ui/button";
import type { Translator } from "../../i18n";
import { formatPlayTime } from "./dashboardUtils";
import { UsageTable } from "./UsageTable";

interface PlayTimeDialogProps {
  roles: readonly Role[];
  t: Translator;
  onClose: () => void;
  onError: (error: unknown) => void;
}

export function PlayTimeDialog({ roles, t, onClose, onError }: PlayTimeDialogProps): JSX.Element {
  const [summary, setSummary] = useState<PlayTimeSummaryRecord | null>(null);

  useEffect(() => {
    let isCurrent = true;
    void window.rionStudio.getPlayTimeSummary()
      .then((value) => {
        if (isCurrent) setSummary(value);
      })
      .catch((error: unknown) => {
        if (isCurrent) onError(error);
      });
    return () => {
      isCurrent = false;
    };
  }, [onError]);

  const names = new Map(roles.map((role) => [role.id, role.name]));
  const rows = (summary?.roles ?? [])
    .filter((entry) => names.has(entry.roleId))
    .sort((left, right) => right.totals.weekMs - left.totals.weekMs ||
      right.totals.totalMs - left.totals.totalMs);
  const cells = (totals: PlayTimeSummaryRecord["overall"]): string[] =>
    [totals.todayMs, totals.weekMs, totals.totalMs].map((value) => formatPlayTime(value, t));
  return (
    <AppDialog
      isOpen
      description={t("playTime.description")}
      footer={<Button type="button" onClick={onClose}>{t("common.close")}</Button>}
      title={t("playTime.title")}
      onClose={onClose}
    >
      {summary === null ? (
        <p className="text-control text-muted-foreground" role="status">{t("playTime.loading")}</p>
      ) : (
        <UsageTable
          columns={[t("playTime.today"), t("playTime.week"), t("playTime.total")]}
          footer={{ label: t("playTime.overall"), values: cells(summary.overall) }}
          nameLabel={t("usage.role")}
          rows={rows.map((entry) => ({
            id: entry.roleId,
            label: names.get(entry.roleId)!,
            values: cells(entry.totals)
          }))}
        />
      )}
    </AppDialog>
  );
}
