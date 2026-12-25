import { app, BrowserWindow, globalShortcut, Menu, Notification, shell } from "electron";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import type { CoreEvent, DesktopPreferencesRecord } from "../../shared/generated";
import type { DesktopCompanionStatus } from "../../shared/desktopCompanion";
import type { AppLanguage } from "../../shared/types";
import type { RionApiArgs, RionApiDispatchMethod, RionApiResult } from "../ipc/apiMethods";
import { normalizeRionBridgeError, RionBridgeError } from "../ipc/errors";
import type { ChromiumExtensionSessions } from "./chromiumExtensionSessions";
import type { ElectronCoreCommandPort } from "./coreApiDispatcher";
import type { ElectronCoreEventSource } from "./coreRendererEventBridge";
import {
  DesktopNotifications,
  type DesktopNotificationContent,
  type NativeNotification
} from "./desktopNotifications";
import type { ElectronFocusedRuntimeShortcutTarget } from
  "./electronFocusedApplicationShortcutController";
import { readLoginItem, writeLoginItem } from "./loginItem";
import { macosRuntimeTabMenuLanguage } from "./macosRuntimeTabMenuTemplate";
import type { RionApiDispatcher } from "./registerIpcBridge";
import type { RendererIdentity } from "./rendererIdentity";
import { ROLE_EXTENSION_MENU_LABELS, roleExtensionMenuTemplate } from "./roleExtensionMenu";
import { resourceUsageSnapshot } from "./roleResourceUsage";
import { createWindowVisibilityToggle, WindowToggleShortcut } from "./windowToggleShortcut";
import { updateWorkspaceStartSites } from "./workspaceStartPage";
import { enableWorkspaceWebDownloads, type WorkspaceWebDownloadResult } from "./workspaceWebDownloads";

interface CompanionRole {
  readonly roleId: string;
  readonly generation: number;
  readonly tabId: string;
  readonly windowId: string;
}

/** Read-only page access used by screenshots and resource usage. */
export interface CompanionPageContents {
  capturePage?: () => Promise<{ isEmpty: () => boolean; toPNG: () => Buffer }>;
  readonly mainFrame?: {
    readonly framesInSubtree?: readonly { readonly osProcessId: number }[];
  };
}

export interface ElectronDesktopCompanionInput {
  readonly core: ElectronCoreCommandPort & ElectronCoreEventSource;
  readonly extensions: Pick<ChromiumExtensionSessions, "menu" | "openPage">;
  readonly focusedRole: () => CompanionRole | null;
  readonly onError: (error: ReturnType<typeof normalizeRionBridgeError>) => void;
  readonly pageContents: (roleId: string, generation: number) => CompanionPageContents | null;
  readonly platform: "darwin" | "win32";
  readonly presentMainWindow: () => Promise<unknown>;
  readonly roles: () => readonly CompanionRole[];
  readonly runtimeTarget: (window?: Electron.BaseWindow) => ElectronFocusedRuntimeShortcutTarget | null;
  readonly showGameWindow: (windowId: string) => Promise<void>;
  readonly showNotice: (roleId: string, generation: number, label: string) => void;
}

const SCREENSHOT_NOTICES: Readonly<Record<AppLanguage, readonly [saved: string, failed: string]>> = {
  "zh-TW": ["已儲存截圖", "無法儲存截圖"],
  "zh-CN": ["已保存截图", "无法保存截图"],
  ja: ["スクリーンショットを保存しました", "スクリーンショットを保存できません"],
  en: ["Screenshot saved", "Couldn't save the screenshot"]
};

/**
 * Connects Core's companion events and preferences to desktop features:
 * notifications, the window shortcut, login item, screenshots and usage.
 */
export class ElectronDesktopCompanion {
  readonly #input: ElectronDesktopCompanionInput;
  readonly #notifications = new DesktopNotifications({
    create: (options) => new Notification(options) as unknown as NativeNotification,
    isSupported: () => Notification.isSupported(),
    onError: (error, content) => {
      if (content.kind === "test") this.#report(error, "DESKTOP_NOTIFICATION_FAILED");
      else console.warn("A desktop notification was rejected.", error);
    }
  });
  readonly #shortcut: WindowToggleShortcut;
  #crashedRoles = new Set<string>();
  #language = macosRuntimeTabMenuLanguage(app.getLocale());
  #preferences: DesktopPreferencesRecord | null = null;
  #disableDownloads: (() => void) | null = null;
  #unsubscribe: (() => void) | null = null;
  #updates: Promise<unknown> = Promise.resolve();

  constructor(input: ElectronDesktopCompanionInput) {
    this.#input = input;
    this.#shortcut = new WindowToggleShortcut({
      registry: globalShortcut,
      toggle: createWindowVisibilityToggle({
        application: app,
        platform: input.platform,
        presentMainWindow: () => this.#presentMainWindow(),
        topLevelWindows: () => BrowserWindow.getAllWindows().filter((window) => !window.getParentWindow())
      })
    });
  }

  async start(): Promise<void> {
    this.#unsubscribe = this.#input.core.subscribeCoreEvents((event) => this.#observe(event));
    this.#disableDownloads = enableWorkspaceWebDownloads({
      directory: () => app.getPath("downloads"),
      finished: (result) => this.#downloadFinished(result)
    });
    this.#preferences = await this.#input.core.invoke({ type: "desktopPreferencesGet" });
    updateWorkspaceStartSites(this.#preferences.webShortcuts ?? []);
    try {
      this.#shortcut.replace(this.#preferences.windowToggleShortcut);
    } catch {
      // Settings show that the saved chord is taken; startup never depends on it.
    }
    if (this.#preferences.autoUpdateExtensions) this.#updateExtensions();
  }

  setLanguage(language: AppLanguage): void {
    this.#language = language;
  }

  #downloadFinished({ fileName, path, state }: WorkspaceWebDownloadResult): void {
    if (state === "completed") {
      this.#notify({ kind: "downloadFinished", fileName }, () => shell.showItemInFolder(path));
      return;
    }
    // The page cannot show this failure, so it does not depend on the general switch.
    this.#notifications.show(this.#language, { kind: "downloadFailed", fileName }, () => undefined);
  }

  /** The focused pane wins; otherwise the tab must show exactly one role. */
  captureFocusedRole(window?: Electron.BaseWindow): void {
    void (async () => {
      const target = this.#input.runtimeTarget(window);
      if (!target) return;
      const visible = this.#input.roles().filter((role) => role.tabId === target.activeTabId);
      const focused = this.#input.focusedRole();
      const role = visible.find((candidate) => candidate.roleId === focused?.roleId) ??
        (visible.length === 1 ? visible[0] : undefined);
      if (!role) {
        throw new RionBridgeError({
          code: "ROLE_SCREENSHOT_TARGET_REQUIRED",
          message: "Click the game to capture first, then take the screenshot."
        });
      }
      await this.captureRole(role.roleId, role.generation);
    })().catch((error: unknown) => this.#report(error, "ROLE_SCREENSHOT_FAILED"));
  }

  async captureRole(roleId: string, generation: number): Promise<void> {
    const [saved, failed] = SCREENSHOT_NOTICES[this.#language];
    try {
      const image = await this.#input.pageContents(roleId, generation)?.capturePage?.();
      if (!image || image.isEmpty()) {
        throw new RionBridgeError({
          code: "ROLE_SCREENSHOT_EMPTY",
          message: "The game page had no picture to capture."
        });
      }
      await this.#input.core.invoke({
        type: "roleScreenshotSave",
        roleId,
        directory: app.getPath("pictures"),
        pngBase64: image.toPNG().toString("base64")
      });
    } catch (error) {
      this.#input.showNotice(roleId, generation, failed);
      throw error;
    }
    this.#input.showNotice(roleId, generation, saved);
  }

  /** The role's extensions at the pointer; the choice opens over the game window. */
  openExtensionMenu(roleId: string, generation: number): void {
    const language = this.#language;
    const menu = this.#input.extensions.menu(roleId);
    if (!menu?.extensions.length || menu.window.isDestroyed()) return;
    Menu.buildFromTemplate(roleExtensionMenuTemplate(menu.extensions, language, (request) => {
      void this.#input.extensions.openPage({ ...request, roleId }).catch(() =>
        this.#input.showNotice(roleId, generation, ROLE_EXTENSION_MENU_LABELS[language].failed));
    })).popup({ window: menu.window });
  }

  dispatcher(fallback: RionApiDispatcher): RionApiDispatcher {
    const invoke = async <Method extends RionApiDispatchMethod>(
      identity: RendererIdentity,
      method: Method,
      args: RionApiArgs<Method>
    ): Promise<RionApiResult<Method>> => {
      let result: unknown;
      switch (method) {
        case "getDesktopCompanionStatus": result = await this.#status(); break;
        case "updateDesktopPreferences": {
          const [preferences] = args as unknown as RionApiArgs<"updateDesktopPreferences">;
          result = await this.#updatePreferences(preferences);
          break;
        }
        case "setOpenAtLogin": {
          const [enabled] = args as unknown as RionApiArgs<"setOpenAtLogin">;
          writeLoginItem(app, this.#input.platform, enabled === true);
          result = await this.#status();
          break;
        }
        case "sendTestNotification":
          this.#notifications.show(this.#language, { kind: "test" }, () => this.#presentMainWindow());
          break;
        case "openScreenshotFolder": await this.#openScreenshotFolder(); break;
        case "getResourceUsage": result = this.#resourceUsage(); break;
        case "getPlayTimeSummary":
          result = await this.#input.core.invoke({ type: "playTimeSummary" });
          break;
        case "undoDeletion": {
          const [waitingForRoom] = args as unknown as RionApiArgs<"undoDeletion">;
          result = await this.#input.core.invoke({
            type: "deletionUndo", ...(waitingForRoom === true ? { waitingForRoom } : {})
          });
          break;
        }
        default: return fallback.invoke(identity, method, args);
      }
      return result as RionApiResult<Method>;
    };
    return { invoke };
  }

  dispose(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#disableDownloads?.();
    this.#disableDownloads = null;
    this.#shortcut.dispose();
    this.#notifications.dispose();
  }

  async #status(): Promise<DesktopCompanionStatus> {
    const preferences = this.#preferences ??
      await this.#input.core.invoke({ type: "desktopPreferencesGet" });
    return {
      preferences,
      windowToggleShortcutActive: preferences.windowToggleShortcut !== undefined &&
        this.#shortcut.registered === preferences.windowToggleShortcut,
      loginItem: readLoginItem(app, this.#input.platform)
    };
  }

  /** Ordered so a refused chord or failed write leaves both sides unchanged. */
  #updatePreferences(preferences: DesktopPreferencesRecord): Promise<DesktopCompanionStatus> {
    const update = this.#updates.then(async () => {
      const previous = this.#shortcut.registered ?? undefined;
      const keepsChord = preferences.windowToggleShortcut === this.#preferences?.windowToggleShortcut;
      if (!keepsChord || preferences.windowToggleShortcut === undefined) {
        this.#shortcut.replace(preferences.windowToggleShortcut);
      }
      try {
        this.#preferences = await this.#input.core.invoke({
          type: "desktopPreferencesReplace", preferences
        });
      } catch (error) {
        this.#shortcut.replace(previous);
        throw error;
      }
      updateWorkspaceStartSites(this.#preferences.webShortcuts ?? []);
      return this.#status();
    });
    this.#updates = update.catch(() => undefined);
    return update;
  }

  async #openScreenshotFolder(): Promise<void> {
    const directory = join(app.getPath("pictures"), "Rion Studio");
    await mkdir(directory, { recursive: true });
    const failure = await shell.openPath(directory);
    if (failure) {
      throw new RionBridgeError({ code: "SCREENSHOT_FOLDER_OPEN_FAILED", message: failure });
    }
  }

  /** One check per launch. Core owns the download, proof and catalogue change. */
  #updateExtensions(): void {
    void this.#input.core.invoke({
      type: "extensions", command: { type: "update", operationId: randomUUID() }
    }).catch((error: unknown) => {
      // Offline or already updating: the Extensions page can check again.
      console.warn("The extension update check did not finish.", error);
    });
  }

  #resourceUsage() {
    return resourceUsageSnapshot(app.getAppMetrics(), this.#input.roles().map((role) => ({
      roleId: role.roleId,
      processIds: new Set(
        this.#input.pageContents(role.roleId, role.generation)?.mainFrame?.framesInSubtree
          ?.map((frame) => frame.osProcessId) ?? [])
    })));
  }

  #observe(event: CoreEvent): void {
    if (event.type === "browserStatuses") {
      const crashed = event.statuses.filter((status) =>
        status.state === "running" && status.issueReason === "runtime-crashed");
      for (const { roleId } of crashed) {
        if (!this.#crashedRoles.has(roleId)) {
          this.#notifyRole(roleId, (roleName) => ({ kind: "roleCrashed", roleName }), false);
        }
      }
      this.#crashedRoles = new Set(crashed.map((status) => status.roleId));
    } else if (event.type === "macroRunFinished") {
      // The editor already shows how a trial ended.
      if (event.run.outcome !== "failed" || event.run.trial) return;
      this.#notify({ kind: "macroFailed", macroName: event.run.macroName }, () => this.#presentMainWindow());
    } else if (event.type === "roleTimerElapsed") {
      const minutes = Math.max(1, Math.round(event.timer.durationSeconds / 60));
      this.#notifyRole(event.timer.roleId, (roleName) => ({ kind: "timerElapsed", roleName, minutes }), true);
    } else if (event.type === "playBreakReminder") {
      // This reminder has its own setting, so the general switch does not apply.
      this.#notifications.show(this.#language, { kind: "breakReminder", minutes: event.minutes },
        () => this.#presentMainWindow());
    }
  }

  #notify(content: DesktopNotificationContent, onClick: () => void): void {
    if (this.#preferences?.systemNotifications) {
      this.#notifications.show(this.#language, content, onClick);
    }
  }

  #notifyRole(
    roleId: string,
    content: (roleName: string) => DesktopNotificationContent,
    opensGame: boolean
  ): void {
    if (!this.#preferences?.systemNotifications) return;
    void this.#input.core.invoke({ type: "appSnapshot" }).then((snapshot) => {
      const roleName = snapshot.state.roles.find((role) => role.id === roleId)?.name;
      if (roleName === undefined) return;
      this.#notify(content(roleName), () => {
        const windowId = opensGame
          ? this.#input.roles().find((role) => role.roleId === roleId)?.windowId
          : undefined;
        if (windowId === undefined) this.#presentMainWindow();
        else void this.#input.showGameWindow(windowId).catch(() => this.#presentMainWindow());
      });
    }).catch((error: unknown) => this.#report(error, "DESKTOP_NOTIFICATION_FAILED"));
  }

  #presentMainWindow(): void {
    void this.#input.presentMainWindow().catch((error: unknown) =>
      this.#report(error, "DESKTOP_COMPANION_PRESENT_FAILED"));
  }

  #report(error: unknown, fallbackCode: string): void {
    this.#input.onError(normalizeRionBridgeError(error, fallbackCode));
  }
}
