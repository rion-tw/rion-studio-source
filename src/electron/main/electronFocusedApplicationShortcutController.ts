import type {
  AppKitRuntimeHostIdentityRecord,
  RuntimeWindowZoomReceiptRecord,
  SystemRuntimeOperationSummaryRecord
} from "../../shared/generated";
import type { ApplicationShortcutCommand } from "../../shared/types";
import { RionBridgeError } from "../ipc/errors";
import type { ChromiumRuntimeExecutorSnapshot } from "./chromiumRuntimeSnapshot";

export interface ElectronFocusedShortcutWindowPort {
  readonly id: number;
  isDestroyed: () => boolean;
  isFullScreen: () => boolean;
  setFullScreen: (fullscreen: boolean) => void;
}

export interface ElectronFocusedRuntimeShortcutTarget {
  readonly activeTabId: string;
  readonly appKitIdentity?: AppKitRuntimeHostIdentityRecord;
  readonly parentNativeHostId: number;
  readonly topologyRevision: number;
  readonly windowGeneration: number;
  readonly windowId: string;
}

export interface ElectronFocusedApplicationShortcutControllerInput {
  readonly platform: "darwin" | "win32";
  readonly executeMainWindowShortcut: (
    command: ApplicationShortcutCommand
  ) => Promise<void>;
  readonly readMainWindow: () => ElectronFocusedShortcutWindowPort;
  readonly readRuntimeSnapshot: () => ChromiumRuntimeExecutorSnapshot;
  /** Handles the command and returns true when an extension page has the focus. */
  readonly runExtensionPageCommand: (
    focusedWindow: ElectronFocusedShortcutWindowPort,
    command: ApplicationShortcutCommand | "quickAccess"
  ) => boolean;
  readonly requestMainWindowQuickAccess: () => void;
  readonly requestRuntimeTabQuickAccess: (tabId: string) => void;
  readonly toggleRuntimeWindowFullscreen: (
    target: ElectronFocusedRuntimeShortcutTarget
  ) => Promise<SystemRuntimeOperationSummaryRecord>;
  readonly zoomRuntimeWindow: (
    target: ElectronFocusedRuntimeShortcutTarget,
    action: "in" | "out" | "reset"
  ) => Promise<RuntimeWindowZoomReceiptRecord>;
  readonly zoomFocusedRuntimeRole?: (
    target: ElectronFocusedRuntimeShortcutTarget,
    action: "in" | "out" | "reset"
  ) => Promise<boolean>;
}

function shortcutError(code: string, message: string): RionBridgeError {
  return new RionBridgeError({ code, message });
}

function runtimeZoomAction(
  command: Extract<
    ApplicationShortcutCommand,
    "zoomReset" | "zoomIn" | "zoomOut"
  >
): "in" | "out" | "reset" {
  if (command === "zoomIn") return "in";
  if (command === "zoomOut") return "out";
  return "reset";
}

function exactRuntimeTarget(
  input: ElectronFocusedApplicationShortcutControllerInput,
  focusedWindow: ElectronFocusedShortcutWindowPort,
  scope: "window" | "tab" = "tab"
): ElectronFocusedRuntimeShortcutTarget {
  const matches = input.readRuntimeSnapshot().windows.filter((window) =>
    window.parentNativeHostId === focusedWindow.id
  );
  if (matches.length !== 1) {
    throw shortcutError(
      "ELECTRON_APPLICATION_SHORTCUT_TARGET_UNAVAILABLE",
      "The focused native window is not an exact Rion Studio runtime host."
    );
  }
  return exactRuntimeSnapshotTarget(input, matches[0]!, scope);
}

function exactRuntimeSnapshotTarget(
  input: ElectronFocusedApplicationShortcutControllerInput,
  runtime: ChromiumRuntimeExecutorSnapshot["windows"][number],
  scope: "window" | "tab"
): ElectronFocusedRuntimeShortcutTarget {
  const expectedAppKit = input.platform === "darwin";
  const tabMatches = runtime.activeTabId.length > 0
    ? runtime.tabIds.includes(runtime.activeTabId)
    : scope === "window" && runtime.visible && runtime.tabIds.length === 0;
  if (
    !runtime.focused || !tabMatches ||
    !Number.isSafeInteger(runtime.parentNativeHostId) ||
    (runtime.parentNativeHostId ?? 0) < 1 ||
    !Number.isSafeInteger(runtime.windowGeneration) ||
    runtime.windowGeneration < 1 ||
    !Number.isSafeInteger(runtime.topologyRevision) ||
    runtime.topologyRevision < 1 ||
    (runtime.appKitIdentity !== undefined) !== expectedAppKit ||
    (runtime.appKitIdentity !== undefined && (
      runtime.appKitIdentity.logicalWindowId !== runtime.windowId ||
      runtime.appKitIdentity.launchGeneration.length === 0 ||
      !Number.isSafeInteger(runtime.appKitIdentity.nativeGeneration) ||
      runtime.appKitIdentity.nativeGeneration < 1
    ))
  ) {
    throw shortcutError(
      "ELECTRON_APPLICATION_SHORTCUT_TARGET_STALE",
      "The focused runtime host lost its exact native and Core ownership fence."
    );
  }
  return Object.freeze({
    activeTabId: runtime.activeTabId,
    ...(runtime.appKitIdentity
      ? { appKitIdentity: Object.freeze({ ...runtime.appKitIdentity }) }
      : {}),
    parentNativeHostId: runtime.parentNativeHostId!,
    topologyRevision: runtime.topologyRevision,
    windowGeneration: runtime.windowGeneration,
    windowId: runtime.windowId
  });
}

function focusedAppKitRuntimeTarget(
  input: ElectronFocusedApplicationShortcutControllerInput,
  scope: "window" | "tab" = "tab"
): ElectronFocusedRuntimeShortcutTarget | null {
  if (input.platform !== "darwin") return null;
  const matches = input.readRuntimeSnapshot().windows.filter((window) =>
    window.focused && window.appKitIdentity !== undefined
  );
  if (matches.length === 0) return null;
  if (matches.length !== 1) {
    throw shortcutError(
      "ELECTRON_APPLICATION_SHORTCUT_TARGET_AMBIGUOUS",
      "AppKit reported more than one focused runtime shortcut target."
    );
  }
  return exactRuntimeSnapshotTarget(input, matches[0]!, scope);
}

/**
 * Preserves the stable shell's focused-window semantics for native menu
 * accelerators. Renderer-issued commands remain explicitly main-window scoped.
 */
export class ElectronFocusedApplicationShortcutController {
  readonly #input: ElectronFocusedApplicationShortcutControllerInput;

  constructor(input: ElectronFocusedApplicationShortcutControllerInput) {
    this.#input = input;
  }

  /**
   * Null when the focused window shows no game tab: the main window, an
   * extension page, or an empty game window.
   */
  runtimeTarget(
    focusedWindow?: ElectronFocusedShortcutWindowPort
  ): ElectronFocusedRuntimeShortcutTarget | null {
    if (focusedWindow !== undefined && (focusedWindow.isDestroyed() ||
      focusedWindow.id === this.#input.readMainWindow().id)) return null;
    const hosts = this.#input.readRuntimeSnapshot().windows.filter((window) =>
      focusedWindow === undefined
        ? window.focused && window.appKitIdentity !== undefined
        : window.parentNativeHostId === focusedWindow.id
    );
    if (hosts.every((host) => host.activeTabId === "" && host.tabIds.length === 0)) return null;
    return focusedWindow === undefined
      ? focusedAppKitRuntimeTarget(this.#input)
      : exactRuntimeTarget(this.#input, focusedWindow);
  }

  executeQuickAccess(
    focusedWindow?: ElectronFocusedShortcutWindowPort
  ): void {
    if (focusedWindow && this.#input.runExtensionPageCommand(focusedWindow, "quickAccess")) return;
    const mainWindow = this.#input.readMainWindow();
    if (mainWindow.isDestroyed()) {
      throw shortcutError(
        "ELECTRON_APPLICATION_SHORTCUT_MAIN_WINDOW_STALE",
        "The Quick Access shortcut lost its exact main-window fallback."
      );
    }
    const appKitTarget = focusedWindow === undefined
      ? focusedAppKitRuntimeTarget(this.#input)
      : null;
    if (appKitTarget !== null) {
      this.#input.requestRuntimeTabQuickAccess(appKitTarget.activeTabId);
      return;
    }
    if (focusedWindow === undefined || focusedWindow.id === mainWindow.id) {
      this.#input.requestMainWindowQuickAccess();
      return;
    }
    if (focusedWindow.isDestroyed()) {
      throw shortcutError(
        "ELECTRON_APPLICATION_SHORTCUT_TARGET_STALE",
        "The focused Quick Access target was destroyed before admission."
      );
    }
    const target = exactRuntimeTarget(this.#input, focusedWindow);
    this.#input.requestRuntimeTabQuickAccess(target.activeTabId);
  }

  async execute(
    command: ApplicationShortcutCommand,
    focusedWindow?: ElectronFocusedShortcutWindowPort
  ): Promise<void> {
    if (command === "newGameWindow" || command === "quitApplication") {
      await this.#input.executeMainWindowShortcut(command);
      return;
    }
    if (focusedWindow && this.#input.runExtensionPageCommand(focusedWindow, command)) return;
    const mainWindow = this.#input.readMainWindow();
    if (mainWindow.isDestroyed()) {
      throw shortcutError(
        "ELECTRON_APPLICATION_SHORTCUT_MAIN_WINDOW_STALE",
        "The application shortcut lost its exact main-window fallback."
      );
    }
    // Electron does not consistently supply its BaseWindow wrapper to an
    // application-menu callback when the retained AppKit NSWindow is key.
    // The live AppKit projection is therefore the authoritative fallback.
    const scope = command === "toggleFullscreen" ? "window" : "tab";
    const appKitTarget = focusedWindow === undefined
      ? focusedAppKitRuntimeTarget(this.#input, scope)
      : null;
    if (appKitTarget !== null) {
      if (command !== "toggleFullscreen" && await this.#input.zoomFocusedRuntimeRole?.(
        appKitTarget, runtimeZoomAction(command))) return;
      const receipt = command === "toggleFullscreen"
        ? await this.#input.toggleRuntimeWindowFullscreen(appKitTarget)
        : await this.#input.zoomRuntimeWindow(
            appKitTarget,
            runtimeZoomAction(command)
          );
      if (receipt.status !== "applied") {
        throw shortcutError(
          "ELECTRON_APPLICATION_SHORTCUT_RUNTIME_NOT_APPLIED",
          "Core did not terminalize the exact focused runtime shortcut as applied."
        );
      }
      return;
    }
    if (focusedWindow === undefined || focusedWindow.id === mainWindow.id) {
      await this.#input.executeMainWindowShortcut(command);
      return;
    }
    if (focusedWindow.isDestroyed()) {
      throw shortcutError(
        "ELECTRON_APPLICATION_SHORTCUT_TARGET_STALE",
        "The focused native shortcut target was destroyed before admission."
      );
    }
    const target = exactRuntimeTarget(this.#input, focusedWindow, scope);
    if (command !== "toggleFullscreen" && await this.#input.zoomFocusedRuntimeRole?.(
      target, runtimeZoomAction(command))) return;
    if (command === "toggleFullscreen" && this.#input.platform === "darwin") {
      // A windowed retained AppKit host still has an exact Electron BaseWindow.
      // Start its visible native action there so the AppKit placement event is
      // authoritative. Once fullscreen rehosting hides that wrapper, the
      // focused-AppKit fallback above routes the exit through Core instead.
      focusedWindow.setFullScreen(!focusedWindow.isFullScreen());
      return;
    }
    const receipt = command === "toggleFullscreen"
      ? await this.#input.toggleRuntimeWindowFullscreen(target)
      : await this.#input.zoomRuntimeWindow(target, runtimeZoomAction(command));
    if (receipt.status !== "applied") {
      throw shortcutError(
        "ELECTRON_APPLICATION_SHORTCUT_RUNTIME_NOT_APPLIED",
        "Core did not terminalize the exact focused runtime shortcut as applied."
      );
    }
  }
}
