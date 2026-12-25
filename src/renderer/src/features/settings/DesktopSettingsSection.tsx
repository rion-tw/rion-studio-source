import { BellRing, FolderOpen, X } from "lucide-react";
import { type JSX, type KeyboardEvent, useEffect, useState } from "react";

import {
  BREAK_REMINDER_MINUTE_OPTIONS,
  formatWindowToggleShortcut,
  windowToggleShortcutFromKeyEvent,
  type DesktopCompanionStatus
} from "../../../../shared/desktopCompanion";
import type { DesktopPreferencesRecord } from "../../../../shared/generated";
import { Button } from "../../components/ui/button";
import { SettingsRow, SettingsSection } from "../../components/ui/patterns";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import type { Translator } from "../../i18n";
import { WebShortcutSettings } from "./WebShortcutSettings";

interface DesktopSettingsSectionProps {
  t: Translator;
  onError: (error: unknown) => void;
}

const NO_REMINDER = "off";

export function DesktopSettingsSection({ t, onError }: DesktopSettingsSectionProps): JSX.Element {
  const [status, setStatus] = useState<DesktopCompanionStatus | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [isTestSent, setIsTestSent] = useState(false);
  const isMacOS = document.documentElement.dataset.platform === "mac";

  useEffect(() => {
    let isCurrent = true;
    void window.rionStudio.getDesktopCompanionStatus()
      .then((value) => {
        if (isCurrent) setStatus(value);
      })
      .catch((error: unknown) => {
        if (isCurrent) onError(error);
      });
    return () => {
      isCurrent = false;
    };
  }, [onError]);

  async function run(action: () => Promise<DesktopCompanionStatus | void>): Promise<boolean> {
    setIsBusy(true);
    try {
      const next = await action();
      if (next) setStatus(next);
      return true;
    } catch (error) {
      onError(error);
      return false;
    } finally {
      setIsBusy(false);
    }
  }

  async function update(change: Partial<DesktopPreferencesRecord>): Promise<boolean> {
    if (!status) return false;
    const preferences = { ...status.preferences, ...change };
    return run(() => window.rionStudio.updateDesktopPreferences(preferences));
  }

  const preferences = status?.preferences;
  const isDisabled = isBusy || !status;
  const loginItem = status?.loginItem ?? "off";
  return (
    <>
      <SettingsSection title={t("settings.notifications")}>
        <SettingsRow
          title={t("settings.systemNotifications")}
          description={
            <span aria-live="polite">
              {t(isTestSent ? "settings.notificationTestSent" : "settings.systemNotificationsDescription")}
            </span>
          }
          control={
            <div className="flex items-center gap-3">
              {preferences?.systemNotifications ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isDisabled}
                  onClick={() => void run(async () => {
                    await window.rionStudio.sendTestNotification();
                    setIsTestSent(true);
                  })}
                >
                  <BellRing size={14} />
                  {t("settings.notificationTest")}
                </Button>
              ) : null}
              <Switch
                aria-label={t("settings.systemNotifications")}
                checked={preferences?.systemNotifications ?? false}
                disabled={isDisabled}
                onCheckedChange={(systemNotifications) => {
                  setIsTestSent(false);
                  void update({ systemNotifications });
                }}
              />
            </div>
          }
        />
        <SettingsRow
          title={t("settings.breakReminder")}
          description={t("settings.breakReminderDescription")}
          control={
            <Select
              disabled={isDisabled}
              value={String(preferences?.breakReminderMinutes ?? NO_REMINDER)}
              onValueChange={(value) => void update({
                breakReminderMinutes: value === NO_REMINDER ? undefined : Number(value)
              })}
            >
              <SelectTrigger aria-label={t("settings.breakReminder")} className="settings-menu-control">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_REMINDER}>{t("settings.breakReminderOff")}</SelectItem>
                {BREAK_REMINDER_MINUTE_OPTIONS.map((minutes) => (
                  <SelectItem key={minutes} value={String(minutes)}>
                    {t("settings.breakReminderMinutes").replace("{count}", String(minutes))}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
      </SettingsSection>

      <SettingsSection title={t("settings.webSites")}>
        <WebShortcutSettings
          disabled={isDisabled}
          shortcuts={preferences?.webShortcuts ?? []}
          t={t}
          onChange={(webShortcuts) => update({ webShortcuts })}
        />
      </SettingsSection>

      <SettingsSection title={t("settings.desktop")}>
        <SettingsRow
          title={t("settings.openAtLogin")}
          description={t(
            loginItem === "unavailable"
              ? "settings.openAtLoginUnavailable"
              : loginItem === "requires-approval"
                ? isMacOS ? "settings.openAtLoginApprovalMac" : "settings.openAtLoginApprovalWindows"
                : "settings.openAtLoginDescription"
          )}
          control={
            <Switch
              aria-label={t("settings.openAtLogin")}
              checked={loginItem === "on" || loginItem === "requires-approval"}
              disabled={isDisabled || loginItem === "unavailable"}
              onCheckedChange={(enabled) => void run(() => window.rionStudio.setOpenAtLogin(enabled))}
            />
          }
        />
        <SettingsRow
          title={t("settings.autoUpdateExtensions")}
          description={t("settings.autoUpdateExtensionsDescription")}
          control={
            <Switch
              aria-label={t("settings.autoUpdateExtensions")}
              checked={preferences?.autoUpdateExtensions ?? false}
              disabled={isDisabled}
              onCheckedChange={(autoUpdateExtensions) => void update({ autoUpdateExtensions })}
            />
          }
        />
        <SettingsRow
          title={t("settings.windowToggleShortcut")}
          description={t(
            preferences?.windowToggleShortcut && !status?.windowToggleShortcutActive
              ? "settings.windowToggleShortcutTaken"
              : isMacOS
                ? "settings.windowToggleShortcutDescriptionMac"
                : "settings.windowToggleShortcutDescriptionWindows"
          )}
          control={
            <WindowToggleShortcutRecorder
              disabled={isDisabled}
              platform={isMacOS ? "darwin" : "win32"}
              shortcut={preferences?.windowToggleShortcut}
              t={t}
              onChange={(windowToggleShortcut) => void update({ windowToggleShortcut })}
            />
          }
        />
        <SettingsRow
          title={t("settings.screenshots")}
          description={t("settings.screenshotsDescription")
            .replace("{shortcut}", isMacOS ? "⇧⌘S" : "Ctrl+Shift+S")}
          control={
            <Button
              type="button"
              variant="outline"
              disabled={isBusy}
              onClick={() => void run(() => window.rionStudio.openScreenshotFolder())}
            >
              <FolderOpen size={14} />
              {t("settings.screenshotsOpen")}
            </Button>
          }
        />
      </SettingsSection>
    </>
  );
}

interface WindowToggleShortcutRecorderProps {
  disabled: boolean;
  platform: "darwin" | "win32";
  shortcut: string | undefined;
  t: Translator;
  onChange: (shortcut: string | undefined) => void;
}

function WindowToggleShortcutRecorder({
  disabled,
  platform,
  shortcut,
  t,
  onChange
}: WindowToggleShortcutRecorderProps): JSX.Element {
  const [isRecording, setIsRecording] = useState(false);

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (!isRecording || event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      setIsRecording(false);
      return;
    }
    const recorded = windowToggleShortcutFromKeyEvent(event, platform);
    if (!recorded) return;
    setIsRecording(false);
    if (recorded !== shortcut) onChange(recorded);
  }

  return (
    <div className="flex items-center gap-1.5">
      <Button
        type="button"
        variant="outline"
        aria-label={t("settings.windowToggleShortcutRecord")}
        aria-pressed={isRecording}
        disabled={disabled}
        onBlur={() => setIsRecording(false)}
        onClick={() => setIsRecording(true)}
        onKeyDown={handleKeyDown}
      >
        {isRecording
          ? t("settings.windowToggleShortcutRecording")
          : shortcut
            ? formatWindowToggleShortcut(shortcut, platform)
            : t("settings.windowToggleShortcutOff")}
      </Button>
      {shortcut ? (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={t("settings.windowToggleShortcutClear")}
          disabled={disabled}
          onClick={() => onChange(undefined)}
        >
          <X size={14} />
        </Button>
      ) : null}
    </div>
  );
}
