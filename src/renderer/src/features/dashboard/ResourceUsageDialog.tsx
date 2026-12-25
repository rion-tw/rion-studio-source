import { type JSX, useEffect, useState } from "react";

import type { ProcessUsage, ResourceUsageSnapshot } from "../../../../shared/desktopCompanion";
import type { Role } from "../../../../shared/types";
import { AppDialog } from "../../components/AppDialog";
import { Button } from "../../components/ui/button";
import type { Translator } from "../../i18n";
import { formatBytes } from "../../lib/formatBytes";
import { UsageTable } from "./UsageTable";

const SAMPLE_INTERVAL_MS = 2_000;

interface ResourceUsageDialogProps {
  roles: readonly Role[];
  t: Translator;
  onClose: () => void;
  onError: (error: unknown) => void;
}

function cells(usage: ProcessUsage): string[] {
  return [`${usage.cpuPercent.toFixed(1)}%`, formatBytes(usage.memoryBytes)];
}

export function ResourceUsageDialog({ roles, t, onClose, onError }: ResourceUsageDialogProps): JSX.Element {
  const [usage, setUsage] = useState<ResourceUsageSnapshot | null>(null);

  useEffect(() => {
    let timer: number | undefined;
    let isCurrent = true;
    const sample = async (isBaseline: boolean): Promise<void> => {
      try {
        const next = await window.rionStudio.getResourceUsage();
        if (!isCurrent) return;
        // CPU is measured between two samples, so the first one has none.
        if (!isBaseline) setUsage(next);
        // event-topology-exception: resource-usage-sampling
        timer = window.setTimeout(() => void sample(false), isBaseline ? SAMPLE_INTERVAL_MS / 2 : SAMPLE_INTERVAL_MS);
      } catch (error) {
        if (isCurrent) onError(error);
      }
    };
    void sample(true);
    return () => {
      isCurrent = false;
      window.clearTimeout(timer);
    };
  }, [onError]);

  const names = new Map(roles.map((role) => [role.id, role.name]));
  return (
    <AppDialog
      isOpen
      description={t("usage.description")}
      footer={<Button type="button" onClick={onClose}>{t("common.close")}</Button>}
      title={t("usage.title")}
      onClose={onClose}
    >
      {usage === null ? (
        <p className="text-control text-muted-foreground" role="status">{t("usage.loading")}</p>
      ) : (
        <UsageTable
          columns={[t("usage.cpu"), t("usage.memory")]}
          footer={{ label: t("usage.total"), values: cells(usage.total) }}
          nameLabel={t("usage.role")}
          rows={[
            ...[...usage.roles]
              .sort((left, right) => right.memoryBytes - left.memoryBytes)
              .map((role) => ({
                id: role.roleId,
                label: names.get(role.roleId) ?? role.roleId,
                values: cells(role)
              })),
            { id: "graphics", label: t("usage.graphics"), values: cells(usage.graphics) }
          ]}
        />
      )}
    </AppDialog>
  );
}
