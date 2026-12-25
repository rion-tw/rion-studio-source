import { DatabaseBackup, History } from "lucide-react";
import { type JSX, useEffect, useState } from "react";

import type { DataBackup, PortableImportPreview } from "../../../../shared/types";
import { Button } from "../../components/ui/button";
import { SettingsRow, SettingsSection } from "../../components/ui/patterns";
import type { TranslationKey, Translator } from "../../i18n";
import { formatBytes } from "../../lib/formatBytes";

interface DataBackupSettingsSectionProps {
  disabled: boolean;
  t: Translator;
  onError: (error: unknown) => void;
  onPreview: (preview: PortableImportPreview) => void;
  /** Changes after a restore, which itself adds a backup. */
  revision: number;
}

export function DataBackupSettingsSection({
  disabled,
  t,
  onError,
  onPreview,
  revision
}: DataBackupSettingsSectionProps): JSX.Element {
  const [backups, setBackups] = useState<DataBackup[] | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [isCreated, setIsCreated] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    void window.rionStudio.listDataBackups()
      .then((value) => {
        if (isCurrent) setBackups(value);
      })
      .catch((error: unknown) => {
        if (isCurrent) onError(error);
      });
    return () => {
      isCurrent = false;
    };
  }, [onError, revision]);

  async function run(action: () => Promise<void>): Promise<void> {
    setIsBusy(true);
    setIsCreated(false);
    try {
      await action();
    } catch (error) {
      onError(error);
    } finally {
      setIsBusy(false);
    }
  }

  const totalBytes = (backups ?? []).reduce((total, backup) => total + backup.sizeBytes, 0);
  return (
    <SettingsSection>
      <SettingsRow
        title={t("settings.dataBackups")}
        description={
          <span aria-live="polite">
            {backups === null
              ? t("settings.dataBackupsLoading")
              : backups.length === 0
                ? t("settings.dataBackupsEmpty")
                : t("settings.dataBackupsDescription")
                    .replace("{count}", String(backups.length))
                    .replace("{size}", formatBytes(totalBytes))}
            {isCreated ? ` ${t("settings.dataBackupCreated")}` : null}
          </span>
        }
        control={
          <Button
            type="button"
            variant="outline"
            disabled={disabled || isBusy}
            onClick={() => void run(async () => {
              setBackups(await window.rionStudio.createDataBackup());
              setIsCreated(true);
            })}
          >
            <DatabaseBackup size={14} />
            {t("settings.dataBackupCreate")}
          </Button>
        }
      />
      {backups && backups.length > 0 ? (
        <ul className="app-scroll-region max-h-72 overflow-y-auto" data-testid="data-backups">
          {backups.map((backup) => {
            const date = new Date(backup.createdAt).toLocaleString();
            return (
              <li
                key={backup.id}
                className="glass-divider flex items-center justify-between gap-3 border-b px-4 py-2 last:border-b-0"
              >
                <div className="min-w-0">
                  <p className="truncate text-control font-medium text-foreground">{date}</p>
                  <p className="truncate text-caption text-muted-foreground">
                    {[
                      t(backupKindKey(backup.label)),
                      backup.appVersion
                        ? t("settings.dataBackupVersion").replace("{version}", backup.appVersion)
                        : null,
                      formatBytes(backup.sizeBytes)
                    ].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={t("settings.dataBackupRestoreLabel").replace("{date}", date)}
                  disabled={disabled || isBusy}
                  onClick={() => void run(async () => {
                    onPreview(await window.rionStudio.previewDataBackup(backup.id));
                  })}
                >
                  <History size={14} />
                  {t("settings.dataBackupRestore")}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </SettingsSection>
  );
}

function backupKindKey(label: string): TranslationKey {
  if (label === "manual") return "settings.dataBackupKindManual";
  if (label === "before-restore") return "settings.dataBackupKindBeforeRestore";
  return "settings.dataBackupKindStartup";
}
