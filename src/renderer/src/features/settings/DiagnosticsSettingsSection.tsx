import { Download, ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import { type JSX, memo, useCallback, useEffect, useMemo, useState } from "react";

import type {
  LogEntry,
  LogLevel,
  LogSource,
  LogStorageStatus,
} from "../../../../shared/types";
import { hasDiagnosticCollectionFailure } from "../../../../shared/diagnosticsCollection";
import { CLEAR_LOGS_AFTER_DIAGNOSTICS_EXPORT_STORAGE_KEY } from "../../app/constants";
import { LatestRequestGate } from "../../app/operationState";
import { useConfirmation } from "../../components/confirmation";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { Surface } from "../../components/ui/patterns";
import { Switch } from "../../components/ui/switch";
import type { Translator } from "../../i18n";
import { matchesLogSearch } from "./logSearch";

const ALL = "all";

export function DiagnosticsSettingsSection({
  t,
  onError
}: {
  t: Translator;
  onError: (error: unknown) => void;
}): JSX.Element {
  const confirm = useConfirmation();
  const [status, setStatus] = useState<LogStorageStatus | null>(null);
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [search, setSearch] = useState("");
  const [level, setLevel] = useState<LogLevel | typeof ALL>(ALL);
  const [source, setSource] = useState<LogSource | typeof ALL>(ALL);
  const [live, setLive] = useState(true);
  const [clearLogsAfterExport, setClearLogsAfterExport] = useState(
    () => localStorage.getItem(CLEAR_LOGS_AFTER_DIAGNOSTICS_EXPORT_STORAGE_KEY) !== "false"
  );
  const [busy, setBusy] = useState(false);
  const [logRequests] = useState(() => new LatestRequestGate());
  const [reloadCount, setReloadCount] = useState(0);
  const [exportStatus, setExportStatus] = useState<"complete" | "partial" | null>(null);
  const query = useMemo(() => ({
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(level !== ALL ? { levels: [level] } : {}),
    ...(source !== ALL ? { sources: [source] } : {}),
    limit: 100
  }), [level, search, source]);

  const refresh = useCallback(async () => {
    const request = logRequests.begin();
    setBusy(true);
    try {
      const [nextStatus, page] = await Promise.all([
        window.rionStudio.getLogStatus(), window.rionStudio.queryLogs(query)
      ]);
      if (!logRequests.isCurrent(request)) return;
      setStatus(nextStatus);
      setEntries(page.entries);
      setCursor(page.nextCursor);
    } catch (error) { onError(error); }
    finally { if (logRequests.isCurrent(request)) setBusy(false); }
  }, [logRequests, onError, query]);

  useEffect(() => { void refresh(); }, [refresh, reloadCount]);
  useEffect(() => window.rionStudio.onLogEntryAdded((entry) => {
    if (!live) return;
    if (level !== ALL && entry.level !== level) return;
    if (source !== ALL && entry.source !== source) return;
    if (!matchesLogSearch(entry, search)) return;
    // A refresh can already have returned the entry this event announces.
    setEntries((current) => current.some(({ id }) => id === entry.id) ? current : [entry, ...current].slice(0, 500));
  }), [level, live, search, source]);
  async function run(action: () => Promise<unknown>): Promise<void> {
    setBusy(true);
    // The filters can change while the action runs, so reload through the effect that holds the current query.
    try { await action(); setReloadCount((count) => count + 1); } catch (error) { onError(error); }
    finally { setBusy(false); }
  }

  async function clearLogs(): Promise<void> {
    const approved = await confirm({
      title: t("settings.logsClearTitle"), description: t("settings.logsClearDescription"),
      confirmLabel: t("settings.logsClear"), cancelLabel: t("confirm.cancel"), tone: "destructive"
    });
    if (approved) await run(() => window.rionStudio.clearLogs());
  }

  async function exportDiagnostics(): Promise<void> {
    await run(async () => {
      setExportStatus(null);
      const result = await window.rionStudio.exportDiagnostics();
      if (result) setExportStatus(hasDiagnosticCollectionFailure(result.collectionErrorCodes) ? "partial" : "complete");
      if (result && clearLogsAfterExport) {
        await window.rionStudio.clearLogs();
      }
    });
  }

  function updateClearLogsAfterExport(enabled: boolean): void {
    setClearLogsAfterExport(enabled);
    localStorage.setItem(CLEAR_LOGS_AFTER_DIAGNOSTICS_EXPORT_STORAGE_KEY, String(enabled));
  }

  async function loadMore(): Promise<void> {
    if (!cursor) return;
    const request = logRequests.begin();
    setBusy(true);
    try {
      const page = await window.rionStudio.queryLogs({ ...query, cursor });
      if (!logRequests.isCurrent(request)) return;
      // Offset pages shift when new entries arrive, so a page can repeat rows already shown.
      setEntries((current) => {
        const shown = new Set(current.map((entry) => entry.id));
        return [...current, ...page.entries.filter((entry) => !shown.has(entry.id))];
      });
      setCursor(page.nextCursor);
    } catch (error) { onError(error); }
    finally { if (logRequests.isCurrent(request)) setBusy(false); }
  }

  return (
    <div className="grid gap-5">
      {exportStatus && <p role="status" className="text-body text-muted-foreground">
        {t(exportStatus === "partial" ? "settings.logsExportPartial" : "settings.logsExportComplete")}
      </p>}
      <section className="grid gap-2">
        <Surface className="settings-group overflow-hidden [&>*:last-child]:border-b-0" radius="md">
          <div className="settings-row glass-divider flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-body font-semibold text-foreground">{t("settings.logsStorage")}</p>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                {status ? t("settings.logsStorageSummary")
                  .replace("{entries}", String(status.entryCount))
                  .replace("{size}", formatBytes(status.totalBytes))
                  .replace("{days}", String(status.retentionDays))
                  .replace("{limit}", formatBytes(status.maxBytes)) : t("settings.logsLoading")}
              </p>
              {status ? <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                {t("settings.logsLevelEvidence")
                  .replace("{level}", status.currentLevel.toUpperCase())
                  .replace("{debug}", String(status.debugEntryCount))
                  .replace("{info}", String(status.infoEntryCount))
                  .replace("{warn}", String(status.warnEntryCount))
                  .replace("{error}", String(status.errorEntryCount))}
              </p> : null}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={() => void window.rionStudio.revealLogs().catch(onError)}><ExternalLink size={14} />{t("settings.logsOpenFolder")}</Button>
              <Button variant="outline" disabled={busy} onClick={() => void exportDiagnostics()}><Download size={14} />{t("settings.logsExport")}</Button>
              <Button variant="outline" disabled={busy} onClick={() => void clearLogs()}><Trash2 size={14} />{t("settings.logsClear")}</Button>
            </div>
          </div>
          <div className="settings-row glass-divider flex items-center justify-between gap-3 border-b px-4 py-3">
            <div>
              <p className="text-body font-semibold text-foreground">{t("settings.logsClearAfterExport")}</p>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{t("settings.logsClearAfterExportDescription")}</p>
            </div>
            <Switch
              aria-label={t("settings.logsClearAfterExport")}
              checked={clearLogsAfterExport}
              disabled={busy}
              onCheckedChange={updateClearLogsAfterExport}
            />
          </div>
          <div className="settings-row flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-body font-semibold text-foreground">{t("settings.logsLevel")}</p>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{t("settings.logsLevelDescription")}</p>
            </div>
            <Select value={status?.currentLevel ?? "debug"} onValueChange={(value) => void run(() => window.rionStudio.setLogLevel(value as LogLevel))}>
              <SelectTrigger className="w-32 settings-menu-control" aria-label={t("settings.logsLevel")}><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="info">Info</SelectItem><SelectItem value="debug">Debug</SelectItem></SelectContent>
            </Select>
          </div>
        </Surface>
      </section>

      <section className="grid gap-2">
        <Surface className="settings-group overflow-hidden [&>*:last-child]:border-b-0" radius="md">
          <div className="settings-row glass-divider flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="whitespace-nowrap text-body font-semibold text-foreground">{t("settings.logsViewer")}</p>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{t("settings.logsViewerDescription")}</p>
            </div>
            <div className="flex w-full flex-wrap justify-end gap-2">
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void refresh()}>
                <RefreshCw className={busy ? "animate-spin" : ""} size={14} />
                {t("settings.logsRefresh")}
              </Button>
              <Input className="min-w-44 w-auto" aria-label={t("settings.logsSearch")} value={search} placeholder={t("settings.logsSearch")} onChange={(event) => setSearch(event.target.value)} />
              <Select value={level} onValueChange={(value) => setLevel(value as LogLevel | typeof ALL)}>
                <SelectTrigger className="w-28 settings-menu-control" aria-label={t("settings.logsLevelFilter")}><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={ALL}>{t("settings.logsAllLevels")}</SelectItem>{(["debug", "info", "warn", "error"] as const).map((item) => <SelectItem key={item} value={item}>{item.toUpperCase()}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={source} onValueChange={(value) => setSource(value as LogSource | typeof ALL)}>
                <SelectTrigger className="w-36 settings-menu-control" aria-label={t("settings.logsSourceFilter")}><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={ALL}>{t("settings.logsAllSources")}</SelectItem>{(["main", "preload", "renderer", "ipc", "browser", "extension", "macro", "persistence", "update"] as const).map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent>
              </Select>
              <Button type="button" variant={live ? "default" : "outline"} onClick={() => setLive((value) => !value)}>{t(live ? "settings.logsLiveOn" : "settings.logsLiveOff")}</Button>
            </div>
          </div>
          <div className="max-h-[430px] overflow-auto bg-muted/35 font-mono text-caption">
            {entries.length ? entries.map((entry) => <LogEntryRow key={entry.id} entry={entry} />) : <p className="p-6 text-center text-muted-foreground">{t("settings.logsEmpty")}</p>}
          </div>
          {cursor ? <div className="border-t border-border/50 p-3 text-center"><Button variant="outline" disabled={busy} onClick={() => void loadMore()}>{t("settings.logsLoadMore")}</Button></div> : null}
        </Surface>
      </section>
    </div>
  );
}

// Live logging prepends entries to as many as 500 rows; only the new one needs to render.
const LogEntryRow = memo(function LogEntryRow({ entry }: { entry: LogEntry }): JSX.Element {
  const source = entry.source;
  return <details className="border-b border-border/40 px-3 py-2 last:border-0"><summary className="cursor-pointer list-none"><span className="text-muted-foreground">{new Date(entry.timestamp).toLocaleTimeString()}</span> <span className={entry.level === "error" ? "text-destructive" : entry.level === "warn" ? "text-warning-foreground" : "text-foreground"}>[{entry.level.toUpperCase()}]</span> <span className="text-muted-foreground">[{source}]</span> {entry.message}</summary>{entry.context || entry.error ? <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded-xs bg-muted/55 p-2 text-muted-foreground">{JSON.stringify({ context: entry.context, error: entry.error }, null, 2)}</pre> : null}</details>;
});

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}
