import { WindowsRuntimeTabDragGeometry } from "./windowsRuntimeTabDragGeometry";
import type { RuntimeTabDragStart } from "./runtimeTabDragController";
import { randomUUID } from "node:crypto";
import { windowsRuntimeTabMenu } from "./windowsRuntimeTabMenu";

import type {
  BrowserWorkspaceDividerPointerReceiptRecord,
  BrowserWorkspaceDividerPointerRecord,
  RuntimeWindowPreferencesRecord
} from "../../shared/generated";
import {
  isWindowsRuntimeHostProjection,
  isWindowsRuntimeHostCommand,
  WINDOWS_RUNTIME_HOST_PROJECTION_CHANNEL,
  type WindowsRuntimeHostMoveTargetProjection,
  type WindowsRuntimeHostProjection,
  type WindowsRuntimeHostTabCommand,
  type WindowsRuntimeHostToolbarCommand,
  type WindowsRuntimeWorkspaceDividerPointerCommand,
  type WindowsRuntimeWorkspaceDividerProjection
} from "../../shared/windowsRuntimeHost";
import { RionBridgeError } from "../ipc/errors";
import type {
  ChromiumRuntimeFullscreenToolbarObservation,
  ChromiumRuntimeWindowChromeLayoutProjection,
  ChromiumRuntimeWindowChromeProjection,
  ChromiumRuntimeWindowPresentationRequest
} from "./chromiumRuntimeFullscreenToolbar";
import type { ChromiumRuntimeHostProjection } from "./chromiumRuntimeHostPorts";
import type { ChromiumRuntimeNativeTabAction } from
  "./chromiumRuntimeNativeWindowController";
import type { ControlledRuntimeTabReloadFence } from
  "./controlledRuntimeTabReload";
import { isExactWorkspaceDividerReceipt } from "./workspaceDividerReceipt";

export const WINDOWS_RUNTIME_CHROME_INSET = 40;
export const WINDOWS_RUNTIME_REVEAL_EDGE_INSET = 2;

interface WindowsRuntimeHostChromeNativePort {
  getContentBounds: () => Readonly<{
    height: number;
    width: number;
    x: number;
    y: number;
  }>;
  isDestroyed: () => boolean;
  isFocused: () => boolean;
  focus: () => void;
  isFullScreen: () => boolean;
  isMaximized: () => boolean;
  isMinimized: () => boolean;
  maximize: () => void;
  minimize: () => void;
  setFullScreen: (fullscreen: boolean) => void;
  unmaximize: () => void;
}

interface Deferred<Value> {
  readonly promise: Promise<Value>;
  readonly resolve: (value: Value) => void;
  readonly reject: (error: unknown) => void;
}

interface ActiveWorkspaceDividerGesture {
  indicatorsRetired?: boolean;
  readonly attemptGeneration: string;
  readonly dividerIndex: number;
  readonly gestureId: string;
  lastPointerSequence: number;
  topologyRevision: number;
  readonly tabId: string;
}

type WindowsNativePresentationEvent =
  | "enteredFullscreen"
  | "leftFullscreen"
  | "maximized"
  | "unmaximized";

function deferred<Value>(): Deferred<Value> {
  let resolve!: (value: Value) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Value>((accept, deny) => {
    resolve = accept;
    reject = deny;
  });
  return { promise, resolve, reject };
}

function chromeError(code: string, message: string): RionBridgeError {
  return new RionBridgeError({ code, message });
}

/** A host-document command that lost only to a newer projection of its exact
 * host, or to that host's retirement: an expected supersede, not forged input. */
class SupersededHostCommand extends RionBridgeError {}

function nativePresentation(
  native: WindowsRuntimeHostChromeNativePort
): ChromiumRuntimeWindowPresentationRequest["presentation"] {
  return native.isFullScreen()
    ? "fullscreen"
    : native.isMaximized() ? "maximized" : "normal";
}

/**
 * Owns the bundled Windows tab row and its event-bound native presentation
 * lane. It never commits Core state; only the requesting Rust effect may do so.
 */
export class WindowsRuntimeHostChromeController {
  #nativeClose: Promise<void> | null = null;
  readonly tabDragGeometry: WindowsRuntimeTabDragGeometry;
  readonly #requestTabDrag: ((start: RuntimeTabDragStart) => void) | undefined;
  readonly #resizeIndicators: import("./windowsWorkspaceResizeIndicators").WorkspaceResizeIndicatorPort | undefined;
  readonly #windowId: string;
  readonly #documentUrl: string;
  readonly #native: WindowsRuntimeHostChromeNativePort;
  readonly #beforeEnterFullscreen: (() => void) | undefined;
  readonly #readCursorScreenPoint: (() => Readonly<{ x: number; y: number }>) | null;
  readonly #readProjection: () => ChromiumRuntimeHostProjection;
  readonly #send: (channel: string, projection: WindowsRuntimeHostProjection) => void;
  readonly #requestWindowControl: (
    action: "closeWindow" | "toggleMaximizeWindow" | "toggleFullscreen"
  ) => Promise<void>;
  readonly #requestTabControl: (
    tabId: string,
    action: ChromiumRuntimeNativeTabAction
  ) => Promise<void>;
  readonly #requestTabReload: (
    fence: ControlledRuntimeTabReloadFence
  ) => Promise<void>;
  readonly #readLifecycleEpoch: () => number;
  readonly #requestWorkspaceDividerPointer: (
    event: BrowserWorkspaceDividerPointerRecord
  ) => Promise<BrowserWorkspaceDividerPointerReceiptRecord>;
  readonly #nativeHostId: number;
  readonly #hostGeneration: number;
  #alwaysShow = false;
  #alwaysHideClose = false;
  #appearance: NonNullable<WindowsRuntimeHostProjection["appearance"]> = { language: "en", theme: "light" };
  #lastProjection: WindowsRuntimeHostProjection | null = null;
  #menuOpen = false;
  #popupMenu: ((items: import("electron").MenuItemConstructorOptions[]) => void) | null = null;
  #requestLauncher: (() => Promise<void>) | undefined;
  readonly #onCommandError: (error: unknown) => void;
  #revealed = false;
  #documentReady = false;
  #windowGeneration = 0;
  #topologyRevision = 0;
  #slotLoads = new Map<string, readonly import("../../shared/workspaceSlotLoading").WorkspaceSlotLoadPresentation[]>();
  #slotRetry: ((record: import("../../shared/generated").WorkspaceSlotLoadRecord) => Promise<unknown>) | undefined;
  #projectionRevision = 0;
  #activeTabId: string | null = null;
  #tabs: ChromiumRuntimeWindowChromeProjection["tabs"] = Object.freeze([]);
  #moveTargets: readonly WindowsRuntimeHostMoveTargetProjection[] = Object.freeze([]);
  #contentBounds: ChromiumRuntimeWindowChromeProjection["contentBounds"] | null = null;
  #windowName = "";
  #workspaceBackground: "material" | "black" = "material";
  #workspaceDividers: readonly WindowsRuntimeWorkspaceDividerProjection[] =
    Object.freeze([]);
  readonly #endedIndicatorGestures = new Set<string>();
  readonly #dividerGestures = new Map<string, ActiveWorkspaceDividerGesture>();
  /** Gestures whose start was superseded or whose event failed (reported once). */
  readonly #retiredDividerGestures = new Set<string>();
  #layoutObserver: (() => Promise<void>) | null = null;
  #layoutLane: Promise<void> = Promise.resolve();
  #placementObserver: (() => Promise<void>) | null = null;
  #placementLane: Promise<void> = Promise.resolve();
  readonly #nativePlacementTasks = new Set<Promise<void>>();
  #commandLane: Promise<void> = Promise.resolve();
  #pendingMinimize: Deferred<void> | null = null;
  #pending: {
    readonly request: ChromiumRuntimeWindowPresentationRequest;
    readonly submitNative?: (request: ChromiumRuntimeWindowPresentationRequest, submit: () => void) => void;
    readonly completion: Deferred<ChromiumRuntimeHostProjection>;
    expectedEvent: WindowsNativePresentationEvent | null;
  } | null = null;

  constructor(input: Readonly<{
    beforeEnterFullscreen?: () => void;
    onCommandError?: (error: unknown) => void;
    requestTabDrag?: (start: RuntimeTabDragStart) => void;
    documentUrl: string;
    initialWindowName?: string;
    initialWorkspaceBackground?: "material" | "black";
    native: WindowsRuntimeHostChromeNativePort;
    readProjection: () => ChromiumRuntimeHostProjection;
    readCursorScreenPoint?: () => Readonly<{ x: number; y: number }>;
    requestWindowControl: (
      action: "closeWindow" | "toggleMaximizeWindow" | "toggleFullscreen"
    ) => Promise<void>;
    requestTabControl?: (
      tabId: string,
      action: ChromiumRuntimeNativeTabAction
    ) => Promise<void>;
    requestTabReload?: (
      fence: ControlledRuntimeTabReloadFence
    ) => Promise<void>;
    readLifecycleEpoch?: () => number;
    requestWorkspaceDividerPointer: (
      event: BrowserWorkspaceDividerPointerRecord
    ) => Promise<BrowserWorkspaceDividerPointerReceiptRecord>;
    nativeHostId: number;
    hostGeneration: number;
    send: (channel: string, projection: WindowsRuntimeHostProjection) => void;
    windowId: string;
    resizeIndicators?: import("./windowsWorkspaceResizeIndicators").WorkspaceResizeIndicatorPort;
  }>) {
    this.#onCommandError = input.onCommandError ?? (() => undefined);
    this.#requestTabDrag = input.requestTabDrag;
    this.tabDragGeometry = new WindowsRuntimeTabDragGeometry(input.native.getContentBounds.bind(input.native));
    this.#windowId = input.windowId;
    this.#workspaceBackground = input.initialWorkspaceBackground ?? "material";
    this.#windowName = input.initialWindowName ?? "";
    this.#resizeIndicators = input.resizeIndicators;
    this.#documentUrl = input.documentUrl;
    this.#native = input.native;
    this.#beforeEnterFullscreen = input.beforeEnterFullscreen;
    this.#readCursorScreenPoint = input.readCursorScreenPoint ?? null;
    this.#readProjection = input.readProjection;
    this.#requestWindowControl = input.requestWindowControl;
    this.#requestTabControl = input.requestTabControl ?? (() => Promise.reject(chromeError(
      "ELECTRON_WINDOWS_RUNTIME_TAB_CONTROL_UNAVAILABLE",
      "The Core-owned Windows tab control lane is unavailable."
    )));
    this.#requestTabReload = input.requestTabReload ?? (() => Promise.reject(chromeError(
      "ELECTRON_WINDOWS_RUNTIME_TAB_RELOAD_UNAVAILABLE",
      "The controlled Windows Reload lane is unavailable."
    )));
    this.#readLifecycleEpoch = input.readLifecycleEpoch ?? (() => 1);
    if (!Number.isSafeInteger(input.nativeHostId) || input.nativeHostId < 1 ||
        !Number.isSafeInteger(input.hostGeneration) || input.hostGeneration < 1) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_DIVIDER_HOST_INVALID",
        "The Windows divider requires an exact native host generation."
      );
    }
    this.#requestWorkspaceDividerPointer = input.requestWorkspaceDividerPointer;
    this.#nativeHostId = input.nativeHostId;
    this.#hostGeneration = input.hostGeneration;
    this.#send = input.send;
  }

  get contentInset(): number {
    return this.#toolbarVisible()
      ? WINDOWS_RUNTIME_CHROME_INSET
      : WINDOWS_RUNTIME_REVEAL_EDGE_INSET;
  }

  bindLayout(observer: () => Promise<void>): void {
    if (typeof observer !== "function") {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_LAYOUT_OBSERVER_INVALID",
        "The runtime host requires an exact asynchronous layout observer."
      );
    }
    this.#layoutObserver = observer;
  }

  notifySurfaceAttachment(): Promise<void> {
    return this.#relayout();
  }

  bindPlacement(observer: () => Promise<void>): void {
    if (typeof observer !== "function" || this.#placementObserver) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_PLACEMENT_OBSERVER_INVALID",
        "The runtime host requires one exact asynchronous placement observer."
      );
    }
    this.#placementObserver = observer;
  }

  /** Applies the Core-owned Game Window name the control bar shows. */
  applyWindowName(name: string): string {
    if (
      typeof name !== "string" || name.length === 0 || name.length > 512 ||
      name.trim() !== name || [...name].some((character) => {
        const code = character.codePointAt(0)!;
        return code <= 0x1f || code === 0x7f;
      })
    ) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_WINDOW_NAME_INVALID",
        "Core supplied an invalid Windows runtime-window name."
      );
    }
    if (name === this.#windowName) return this.#windowName;
    this.#windowName = name;
    this.#advanceProjection();
    this.#publish();
    return this.#windowName;
  }

  async applyCoreProjection(
    projection: ChromiumRuntimeWindowChromeProjection
  ): Promise<void> {
    await this.#applyProjection(projection);
  }

  async applyRetainedPhaseLayoutProjection(
    projection: ChromiumRuntimeWindowChromeLayoutProjection
  ): Promise<void> {
    const phaseByTab = new Map(this.#tabs.map((tab) => [tab.tabId, tab.phase]));
    if (
      projection.tabs.length !== this.#tabs.length ||
      projection.tabs.some((tab, index) => {
        const prior = this.#tabs[index];
        return !prior || prior.tabId !== tab.tabId || prior.name !== tab.name ||
          prior.active !== tab.active || prior.hidden !== tab.hidden ||
          !phaseByTab.has(tab.tabId);
      })
    ) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_LAYOUT_PHASE_FENCE_STALE",
        "A Windows layout-only projection cannot invent or replace Core tab phase state."
      );
    }
    await this.#applyProjection({
      ...projection,
      moveTargets: this.#moveTargets,
      tabs: projection.tabs.map((tab) => ({
        ...tab,
        phase: phaseByTab.get(tab.tabId)!
      }))
    });
  }

  async #applyProjection(
    projection: ChromiumRuntimeWindowChromeProjection
  ): Promise<void> {
    if (
      projection.windowId !== this.#windowId ||
      !Number.isSafeInteger(projection.windowGeneration) ||
      projection.windowGeneration < 1 ||
      !Number.isSafeInteger(projection.topologyRevision) ||
      projection.topologyRevision < 1 ||
      (this.#windowGeneration !== 0 &&
        projection.windowGeneration !== this.#windowGeneration) ||
      projection.topologyRevision < this.#topologyRevision
    ) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_CHROME_PROJECTION_STALE",
        "The Windows toolbar projection lost its exact Core fence."
      );
    }
    const tabs = Object.freeze(projection.tabs.map((tab) => Object.freeze({
      ...tab
    })));
    const contentBounds = Object.freeze({ ...projection.contentBounds });
    const moveTargets = Object.freeze(projection.moveTargets.map((target) =>
      Object.freeze({ ...target })
    ));
    const workspaceDividers = Object.freeze(projection.workspaceDividers.map(
      (divider) => Object.freeze({
        ...divider,
        bounds: Object.freeze({ ...divider.bounds })
      })
    ));
    if (!isWindowsRuntimeHostProjection({
      activeTabId: projection.activeTabId,
      alwaysShowToolbarInFullScreen: this.#alwaysShow,
      contentBounds,
      fullscreen: this.#native.isFullScreen(),
      lifecycleEpoch: this.#currentLifecycleEpoch(),
      moveTargets,
      projectionRevision: 1,
      tabs,
      toolbarVisible: this.#toolbarVisible(),
      topologyRevision: projection.topologyRevision,
      windowGeneration: projection.windowGeneration,
      windowId: projection.windowId,
      windowMaximized: this.#native.isMaximized(),
      windowName: this.#windowName,
      workspaceDividers
    })) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_CHROME_PROJECTION_INVALID",
        "Core supplied malformed Windows toolbar or workspace-divider geometry."
      );
    }
    this.#windowGeneration = projection.windowGeneration;
    this.#topologyRevision = projection.topologyRevision;
    this.#activeTabId = projection.activeTabId;
    this.#tabs = tabs;
    this.#moveTargets = moveTargets;
    this.#contentBounds = contentBounds;
    this.#workspaceBackground = projection.workspaceBackground ?? this.#workspaceBackground;
    this.#workspaceDividers = workspaceDividers;
    this.#advanceProjection();
    this.#publish();
  }

  async applyPreferences(preferences: RuntimeWindowPreferencesRecord): Promise<void> {
    if (typeof preferences.alwaysShowToolbarInFullScreen !== "boolean" ||
        typeof preferences.alwaysHideTabCloseButton !== "boolean") {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_PREFERENCES_INVALID",
        "Core supplied invalid runtime-window preferences."
      );
    }
    if (this.#alwaysShow === preferences.alwaysShowToolbarInFullScreen &&
        this.#alwaysHideClose === preferences.alwaysHideTabCloseButton) return;
    const expectedWindowGeneration = this.#windowGeneration;
    const expectedTopologyRevision = this.#topologyRevision;
    const previousAlwaysShow = this.#alwaysShow;
    const previousHideClose = this.#alwaysHideClose;
    const previousRevealed = this.#revealed;
    this.#alwaysShow = preferences.alwaysShowToolbarInFullScreen;
    this.#alwaysHideClose = preferences.alwaysHideTabCloseButton;
    if (this.#alwaysShow) this.#revealed = false;
    try {
      await this.#relayout();
      if (
        expectedWindowGeneration > 0 && (
          this.#windowGeneration !== expectedWindowGeneration ||
          this.#topologyRevision !== expectedTopologyRevision
        )
      ) {
        throw chromeError(
          "ELECTRON_WINDOWS_RUNTIME_PREFERENCES_FENCE_STALE",
          "The Windows toolbar preference lost its exact Core window fence."
        );
      }
      this.#advanceProjection();
      this.#publish();
    } catch (error) {
      this.#alwaysShow = previousAlwaysShow;
      this.#alwaysHideClose = previousHideClose;
      this.#revealed = previousRevealed;
      try {
        await this.#relayout();
        this.#advanceProjection();
        this.#publish();
      } catch {
        throw chromeError(
          "ELECTRON_WINDOWS_RUNTIME_PREFERENCES_COMPENSATION_FAILED",
          "The Windows toolbar preference could not restore its prior projection."
        );
      }
      throw error;
    }
  }

  documentLoaded(url: string): void {
    if (url !== this.#documentUrl) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_DOCUMENT_MISMATCH",
        "The Windows toolbar loaded outside its canonical packaged document."
      );
    }
    this.#documentReady = true;
    this.#advanceProjection();
    this.#publish();
  }

  bindLauncher(open: () => Promise<void>): void { this.#requestLauncher = open; }

  nativeMenuClosed(): void {
    this.#menuOpen = false;
    void this.nativePointerLeft(() => {
      if (this.#native.isDestroyed()) return false;
      const point = this.#readCursorScreenPoint?.();
      const bounds = this.#native.getContentBounds();
      return !!point && (point.x < bounds.x || point.x >= bounds.x + bounds.width ||
        point.y < bounds.y || point.y >= bounds.y + WINDOWS_RUNTIME_CHROME_INSET);
    }).catch(this.#onCommandError);
  }

  bindTabMenu(popup: (items: import("electron").MenuItemConstructorOptions[]) => void): void {
    this.#popupMenu = popup;
  }

  applyAppearance(appearance: NonNullable<WindowsRuntimeHostProjection["appearance"]>): void {
    if (this.#appearance.language === appearance.language && this.#appearance.theme === appearance.theme) return;
    this.#appearance = Object.freeze({ ...appearance });
    this.#advanceProjection();
    this.#publish();
  }

  bindWorkspaceSlotRetry(retry: (record: import("../../shared/generated").WorkspaceSlotLoadRecord) => Promise<unknown>): void {
    this.#slotRetry = retry;
  }

  applyWorkspaceSlotLoads(tabId: string, slots: readonly import("../../shared/workspaceSlotLoading").WorkspaceSlotLoadPresentation[]): void {
    this.#slotLoads.set(tabId, slots);
    this.#projectionRevision += 1;
    this.#publish();
  }

  /**
   * Admits one host-document IPC command. A supersede republishes the current
   * projection and is dropped quietly; every other failure is still reported.
   */
  submitCommand(url: string, candidate: unknown): Promise<void> {
    return this.handleCommand(url, candidate).catch((error: unknown) => {
      if (!(error instanceof SupersededHostCommand)) this.#onCommandError(error);
    });
  }

  async handleCommand(url: string, candidate: unknown): Promise<void> {
    const validCandidate = isWindowsRuntimeHostCommand(candidate);
    // A repeated close click joins the close already admitted, as OS close does;
    // queued behind it, the click could only meet the projection it retires.
    if (validCandidate && candidate.type === "closeWindow" && this.#nativeClose &&
        url === this.#documentUrl && candidate.windowId === this.#windowId &&
        candidate.projectionRevision <= this.#projectionRevision) return this.#nativeClose;
    const indicatorTerminal = validCandidate && url === this.#documentUrl && candidate.windowId === this.#windowId &&
      candidate.type === "workspaceDividerPointer" && (candidate.phase === "end" || candidate.phase === "cancel")
      ? candidate.gestureId : null;
    if (indicatorTerminal) { this.#endedIndicatorGestures.add(indicatorTerminal); this.#paintResizeIndicators(); }
    const observedDividerPosition = validCandidate &&
      candidate.type === "workspaceDividerPointer" && candidate.phase === "move"
      ? this.#readNativeDividerPosition(candidate)
      : null;
    const isReload = typeof candidate === "object" && candidate !== null &&
      "type" in candidate && candidate.type === "reloadTab";
    const isSlotRetry = validCandidate && candidate.type === "retryWorkspaceSlot";
    let slotRetryTerminal: Promise<void> | null = null;
    let reloadCommand: Extract<
      WindowsRuntimeHostTabCommand,
      { type: "reloadTab" }
    > | null = null;
    let reloadTerminal: Promise<void> | null = null;
    const operation = this.#commandLane.then(() => {
      const validCommand = validCandidate;
      if (this.#native.isDestroyed() && validCommand && url === this.#documentUrl &&
          candidate.windowId === this.#windowId &&
          (candidate.type === "hideToolbar" || candidate.type === "revealToolbar" || candidate.type === "tabDragGeometry")) return;
      const activeDividerContinuation = validCommand &&
        candidate.type === "workspaceDividerPointer" &&
        candidate.phase !== "start" &&
        this.#dividerGestures.has(candidate.gestureId);
      // The pointer keeps streaming after its gesture was dropped; the drop
      // already republished or reported, so its later events end quietly.
      if (validCommand && candidate.type === "workspaceDividerPointer" && candidate.phase !== "start" &&
          url === this.#documentUrl && candidate.windowId === this.#windowId &&
          this.#retiredDividerGestures.has(candidate.gestureId)) {
        if (candidate.phase !== "move") this.#retiredDividerGestures.delete(candidate.gestureId);
        return;
      }
      // Native layout/fullscreen projections can supersede queued hover and
      // paint observations. Cancel those observations without overwriting the
      // latest presentation or turning an expected supersede into a domain error.
      if (validCommand && (candidate.type === "tabDragGeometry" ||
          candidate.type === "hideToolbar" || candidate.type === "revealToolbar") && url === this.#documentUrl &&
          candidate.windowId === this.#windowId && candidate.projectionRevision < this.#projectionRevision) return;
      const currentDragStart = validCommand && candidate.type === "tabDragStart" &&
        candidate.windowGeneration === this.#windowGeneration && candidate.projectionRevision <= this.#projectionRevision;
      if (
        this.#native.isDestroyed() || url !== this.#documentUrl || !validCommand ||
        candidate.windowId !== this.#windowId ||
        (candidate.projectionRevision !== this.#projectionRevision &&
          !activeDividerContinuation && !currentDragStart)
      ) {
        // Commands queue in one lane and an earlier command's Core effect may
        // publish first; only the exact document of this window can lose so.
        const superseded = validCommand && url === this.#documentUrl &&
          candidate.windowId === this.#windowId && (this.#native.isDestroyed() ||
            candidate.projectionRevision < this.#projectionRevision);
        if (superseded && candidate.type === "workspaceDividerPointer" && candidate.phase !== "end" &&
            candidate.phase !== "cancel") this.#retireDividerGesture(candidate.gestureId);
        throw new (superseded ? SupersededHostCommand : RionBridgeError)({
          code: "ELECTRON_WINDOWS_RUNTIME_COMMAND_FENCE_STALE",
          message: `The bundled toolbar command did not match its exact sender projection: ${JSON.stringify(validCommand ? { type: candidate.type, submitted: candidate.projectionRevision, current: this.#projectionRevision, windowId: candidate.windowId } : { malformed: true })}.`
        });
      }
      if (candidate.type === "tabDragGeometry") {
        if (!candidate.tabs.every(tab => this.#tabs.some(t => t.tabId === tab.tabId))) {
          throw chromeError("RUNTIME_TAB_DRAG_GEOMETRY_STALE", "The drag geometry references a retired tab.");
        }
        this.tabDragGeometry.apply(candidate);
        return;
      }
      if (candidate.type === "tabDragStart") {
        const point = this.#readCursorScreenPoint?.();
        if (!currentDragStart || !point || !this.#requestTabDrag || !this.#tabs.some(t => t.tabId === candidate.tabId)) {
          throw chromeError("RUNTIME_TAB_DRAG_UNAVAILABLE", "The exact native tab drag source is unavailable.");
        }
        this.#requestTabDrag({ sessionId: candidate.sessionId, sourceWindowId: this.#windowId,
          tabId: candidate.tabId, ratio: candidate.ratio, point });
        return;
      }
      if (candidate.type === "retryWorkspaceSlot") {
        if (candidate.record.tabId !== this.#activeTabId || !this.#slotRetry) return;
        slotRetryTerminal = this.#slotRetry(candidate.record).then(() => undefined);
        return;
      }
      if (candidate.type === "workspaceDividerPointer") {
        return this.#applyWorkspaceDividerCommand(candidate, observedDividerPosition).catch((error: unknown) => {
          if (candidate.phase !== "end" && candidate.phase !== "cancel" &&
              !this.#dividerGestures.has(candidate.gestureId)) this.#retireDividerGesture(candidate.gestureId);
          throw error;
        });
      } else if (
        candidate.type === "openTabMenu" ||
        candidate.type === "activateTab" || candidate.type === "closeTab" ||
        candidate.type === "hideTab" || candidate.type === "moveTab" ||
        candidate.type === "setTabMuted" ||
        candidate.type === "moveTabToNewWindow" ||
        candidate.type === "reloadTab" || candidate.type === "reorderTab"
      ) {
        if (candidate.type === "reloadTab") {
          reloadCommand = candidate;
          reloadTerminal = this.#applyTabCommand(candidate);
          return;
        }
        return this.#applyTabCommand(candidate);
      } else {
        return this.#applyToolbarCommand(candidate);
      }
    });
    const publishFailure = (error: unknown): never => {
      if (!this.#native.isDestroyed()) {
        // The current projection already superseded the sender; advancing it
        // again would only retire clicks the renderer makes on that projection.
        if (!(error instanceof SupersededHostCommand)) this.#advanceProjection();
        this.#publish();
      }
      throw error;
    };
    const terminal = isReload
      ? operation.then(() => reloadTerminal!).then(
          () => this.#publishReloadCompletion(reloadCommand!),
          publishFailure
        )
      : isSlotRetry ? operation.then(() => slotRetryTerminal).then(() => undefined, publishFailure)
      : operation.catch(publishFailure);
    this.#commandLane = (isReload || isSlotRetry ? operation : terminal).catch(() => undefined);
    return terminal.finally(() => { if (indicatorTerminal) this.#endedIndicatorGestures.delete(indicatorTerminal); });
  }

  async setPresentation(
    request: ChromiumRuntimeWindowPresentationRequest,
    submitNative?: (request: ChromiumRuntimeWindowPresentationRequest, submit: () => void) => void
  ): Promise<ChromiumRuntimeHostProjection> {
    if (
      request.windowId !== this.#windowId ||
      request.windowGeneration !== this.#windowGeneration ||
      request.topologyRevision !== this.#topologyRevision ||
      this.#native.isDestroyed()
    ) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_PRESENTATION_FENCE_STALE",
        "The native presentation request lost its exact Windows host fence."
      );
    }
    if (this.#pending) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_PRESENTATION_BUSY",
        "Another event-bound native presentation request is still active."
      );
    }
    if (nativePresentation(this.#native) === request.presentation) {
      await this.#syncNativePresentation();
      return this.#readProjection();
    }
    const completion = deferred<ChromiumRuntimeHostProjection>();
    this.#pending = { request, completion, expectedEvent: null, submitNative };
    try {
      this.#drivePendingPresentation();
    } catch (error) {
      this.#pending = null;
      completion.reject(error);
    }
    return completion.promise;
  }

  async nativePresentationChanged(event: WindowsNativePresentationEvent): Promise<void> {
    const pending = this.#pending;
    if (!pending) {
      await this.#syncNativePresentation();
      return;
    }
    // Only the exact event armed before the native mutation may advance this
    // transaction. Clearing it before relayout coalesces reentrant duplicate
    // events caused by Chromium view geometry updates.
    if (pending.expectedEvent !== event) return;
    pending.expectedEvent = null;
    try {
      await this.#syncNativePresentation();
    } catch (error) {
      if (this.#pending === pending) this.#pending = null;
      pending.completion.reject(error);
      throw error;
    }
    if (this.#pending !== pending) return;
    if (nativePresentation(this.#native) === pending.request.presentation) {
      this.#pending = null;
      pending.completion.resolve(this.#readProjection());
      return;
    }
    // A later native mode may supersede a final presentation during layout. That
    // exhausts this submission; intermediate fullscreen exit may still advance.
    if (event === "maximized" || event === "enteredFullscreen") {
      this.#pending = null;
      pending.completion.reject(chromeError(
        "ELECTRON_WINDOWS_RUNTIME_PRESENTATION_READBACK_STALE",
        "The acknowledged presentation changed before its layout completed."
      ));
      return;
    }
    try {
      this.#drivePendingPresentation();
    } catch (error) {
      this.#pending = null;
      pending.completion.reject(error);
    }
  }

  nativeBoundsChanged(): Promise<void> {
    const task = this.#applyNativeBoundsChanged();
    this.#nativePlacementTasks.add(task);
    const release = () => { this.#nativePlacementTasks.delete(task); };
    void task.then(release, release);
    return task;
  }

  async settleNativePlacement(): Promise<boolean> {
    const tasks = [...this.#nativePlacementTasks];
    await Promise.all(tasks);
    return tasks.length > 0;
  }

  async #applyNativeBoundsChanged(): Promise<void> {
    // Resize/move events emitted by a programmatic presentation transition
    // belong to that pending event-bound transaction. Their intermediate
    // geometry must not enqueue relayout work ahead of the exact native
    // presentation event; that event applies the one authoritative layout.
    if (this.#pending || this.#native.isMinimized()) return;
    await this.#relayout();
    const observer = this.#placementObserver;
    if (!observer || this.#windowGeneration < 1 || this.#topologyRevision < 1) return;
    const next = this.#placementLane.then(observer);
    this.#placementLane = next.catch(() => undefined);
    return next;
  }

  nativeMinimized(): void {
    const pending = this.#pendingMinimize;
    if (!pending) return;
    this.#pendingMinimize = null;
    if (this.#native.isMinimized()) pending.resolve();
    else pending.reject(chromeError(
      "ELECTRON_WINDOWS_RUNTIME_MINIMIZE_READBACK_MISMATCH",
      "The native minimize event did not match BrowserWindow readback."
    ));
  }

  close(): void {
    this.#slotLoads.clear();
    this.#slotRetry = undefined;
    this.#placementObserver = null;
    void this.drainWorkspaceDividerGestures().catch(() => undefined);
    const pending = this.#pending;
    this.#pending = null;
    pending?.completion.reject(chromeError(
      "ELECTRON_WINDOWS_RUNTIME_PRESENTATION_CLOSED",
      "The native runtime window closed before presentation terminalized."
    ));
    this.#pendingMinimize?.reject(chromeError(
      "ELECTRON_WINDOWS_RUNTIME_MINIMIZE_CLOSED",
      "The native runtime window closed before minimize terminalized."
    ));
    this.#pendingMinimize = null;
  }

  get hasActiveWorkspaceDividerGestures(): boolean {
    return this.#dividerGestures.size > 0;
  }

  drainWorkspaceDividerGestures(): Promise<void> {
    const operation = this.#commandLane.then(
      () => this.#drainWorkspaceDividerGesturesNow()
    );
    this.#commandLane = operation.catch(() => undefined);
    return operation;
  }

  requestNativeClose(): Promise<void> {
    if (this.#nativeClose) return this.#nativeClose;
    const operation = this.#commandLane.then(async () => {
      if (!this.#native.isDestroyed()) await this.#closeWindowNow();
    });
    this.#commandLane = operation.catch(() => undefined);
    return this.#joinableClose(operation);
  }

  /** OS close and repeated close clicks join one Core close per host. */
  #joinableClose(operation: Promise<void>): Promise<void> {
    const terminal: Promise<void> = operation.finally(() => {
      if (this.#nativeClose === terminal) this.#nativeClose = null;
    });
    this.#nativeClose = terminal;
    return terminal;
  }

  async #closeWindowNow(): Promise<void> {
    await this.#drainWorkspaceDividerGesturesNow();
    await this.#requestWindowControl("closeWindow");
  }

  nativePointerLeft(isCurrent: () => boolean): Promise<void> {
    const windowGeneration = this.#windowGeneration;
    const topologyRevision = this.#topologyRevision;
    const operation = this.#commandLane.then(async () => {
      if (!isCurrent() || !this.#documentReady || windowGeneration < 1 ||
          this.#windowGeneration !== windowGeneration ||
          this.#topologyRevision !== topologyRevision) return;
      await this.#applyToolbarCommand({
        type: "hideToolbar",
        projectionRevision: this.#projectionRevision,
        windowId: this.#windowId
      });
    });
    this.#commandLane = operation.catch(() => undefined);
    return operation;
  }

  readCoreFence(): Readonly<{ windowGeneration: number; topologyRevision: number }> {
    return Object.freeze({
      windowGeneration: this.#windowGeneration,
      topologyRevision: this.#topologyRevision
    });
  }

  readObservation(): ChromiumRuntimeFullscreenToolbarObservation {
    const fullscreen = this.#native.isFullScreen();
    const nativeControlsVisible = this.#documentReady && this.#toolbarVisible();
    return Object.freeze({
      alwaysShowToolbarInFullScreen: this.#alwaysShow,
      fullscreen,
      nativeControlsVisible,
      nativeWindowControlCount: nativeControlsVisible ? 3 : 0,
      projectionRevision: this.#projectionRevision,
      revealed: this.#revealed,
      toolbarVisible: this.#toolbarVisible(),
      topologyRevision: this.#topologyRevision,
      windowGeneration: this.#windowGeneration,
      windowId: this.#windowId,
      workspaceBackground: this.#workspaceBackground
    });
  }

  readActiveTabId(): string | null {
    return this.#activeTabId;
  }

  async #applyToolbarCommand(
    command: WindowsRuntimeHostToolbarCommand
  ): Promise<void> {
    if (command.type === "openLauncher") {
      if (this.#native.isDestroyed() || !this.#requestLauncher) {
        throw chromeError("ELECTRON_WINDOWS_LAUNCHER_UNAVAILABLE", "The exact Windows launcher is unavailable.");
      }
      this.#menuOpen = true;
      try { await this.#requestLauncher(); }
      catch (error) { this.#menuOpen = false; throw error; }
      return;
    }
    if (command.type === "minimizeWindow") {
      if (this.#native.isMinimized()) return;
      if (this.#pendingMinimize) {
        throw chromeError(
          "ELECTRON_WINDOWS_RUNTIME_MINIMIZE_BUSY",
          "Another exact native minimize request is still active."
        );
      }
      const completion = deferred<void>();
      this.#pendingMinimize = completion;
      try {
        this.#native.minimize();
      } catch (error) {
        this.#pendingMinimize = null;
        completion.reject(error);
      }
      await completion.promise;
      return;
    }
    if (command.type === "closeWindow") {
      const close = this.#closeWindowNow();
      // An OS close queued behind this click keeps its slot and finds the host retired.
      if (!this.#nativeClose) void this.#joinableClose(close).catch(() => undefined);
      return close;
    }
    if (command.type === "toggleMaximizeWindow" || command.type === "toggleFullscreen") {
      await this.#requestWindowControl(command.type);
      return;
    }
    // The exact native close cancels queued, non-authoritative hover presentation.
    if (this.#native.isDestroyed()) return;
    if (command.type === "hideToolbar" && this.#menuOpen) return;
    if (!this.#native.isFullScreen() || this.#alwaysShow) return;
    const revealed = command.type === "revealToolbar";
    if (this.#revealed === revealed) return;
    this.#revealed = revealed;
    await this.#relayout();
    this.#advanceProjection();
    this.#publish();
  }

  async #applyTabCommand(command: WindowsRuntimeHostTabCommand): Promise<void> {
    const tab = this.#tabs.find((candidate) => candidate.tabId === command.tabId);
    if (!tab || tab.hidden) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_TAB_COMMAND_STALE",
        "The bundled tab command no longer owns an exact visible tab."
      );
    }
    if (command.type === "activateTab" && command.tabId === this.#activeTabId) return;
    if (command.type === "openTabMenu") {
      if (!this.#popupMenu || !this.#lastProjection || this.#native.isDestroyed()) {
        throw chromeError("ELECTRON_WINDOWS_TAB_MENU_UNAVAILABLE", "The exact Windows native tab menu is unavailable.");
      }
      if (this.#lastProjection.lifecycleEpoch !== this.#currentLifecycleEpoch()) {
        // Sleep/resume advances the lifecycle fence without a toolbar change.
        // Capture the menu from a current projection so its Reload is admitted.
        this.#advanceProjection();
        this.#publish();
      }
      this.#menuOpen = true;
      try {
        this.#popupMenu(windowsRuntimeTabMenu(this.#lastProjection, command.tabId, this.#appearance.language,
          selected => { void this.submitCommand(this.#documentUrl, selected); }));
      } catch (error) { this.#menuOpen = false; throw error; }
      return;
    }
    if (command.type === "reloadTab") {
      if (
        command.windowGeneration !== this.#windowGeneration ||
        command.topologyRevision !== this.#topologyRevision ||
        command.lifecycleEpoch !== this.#currentLifecycleEpoch()
      ) {
        throw chromeError(
          "ELECTRON_WINDOWS_RUNTIME_TAB_RELOAD_FENCE_STALE",
          "The visible Windows Reload command lost its captured source fence."
        );
      }
      await this.#requestTabReload(Object.freeze({
        lifecycleEpoch: command.lifecycleEpoch,
        tabId: command.tabId,
        topologyRevision: command.topologyRevision,
        windowGeneration: command.windowGeneration,
        windowId: command.windowId
      }));
      return;
    }
    if (command.type === "moveTab") {
      const target = this.#moveTargets.find((candidate) =>
        candidate.windowId === command.targetWindowId &&
        candidate.windowGeneration === command.targetWindowGeneration
      );
      if (!target) {
        throw chromeError(
          "ELECTRON_WINDOWS_RUNTIME_TAB_MOVE_TARGET_STALE",
          "The visible Windows tab menu lost its exact target window generation."
        );
      }
      await this.#requestTabControl(command.tabId, {
        targetWindowId: target.windowId,
        type: "moveTab"
      });
      return;
    }
    if (command.type === "reorderTab") {
      const visibleIds = this.#tabs
        .filter((candidate) => !candidate.hidden)
        .map((candidate) => candidate.tabId);
      const remaining = visibleIds.filter((tabId) => tabId !== command.tabId);
      const insertionIndex = command.beforeTabId === undefined
        ? remaining.length
        : remaining.indexOf(command.beforeTabId);
      if (insertionIndex < 0) {
        throw chromeError(
          "ELECTRON_WINDOWS_RUNTIME_TAB_REORDER_TARGET_STALE",
          "The Windows tab drag lost its exact visible insertion target."
        );
      }
      const expectedOrder = [...remaining];
      expectedOrder.splice(insertionIndex, 0, command.tabId);
      if (
        expectedOrder.length !== command.orderedVisibleTabIds.length ||
        expectedOrder.some((tabId, index) =>
          tabId !== command.orderedVisibleTabIds[index]
        )
      ) {
        throw chromeError(
          "ELECTRON_WINDOWS_RUNTIME_TAB_REORDER_PREVIEW_STALE",
          "The Windows tab drag did not match its complete visible-order preview."
        );
      }
      const generation = this.#windowGeneration;
      await this.#requestTabControl(command.tabId, {
        ...(command.beforeTabId === undefined
          ? {}
          : { beforeTabId: command.beforeTabId }),
        type: "reorderTab"
      });
      if (this.#native.isDestroyed() || this.#windowGeneration !== generation ||
          !this.#tabs.some((candidate) => candidate.tabId === command.tabId && !candidate.hidden)) {
        throw chromeError(
          "ELECTRON_WINDOWS_RUNTIME_TAB_REORDER_SUPERSEDED",
          "The dragged tab lost its exact window before Core selection."
        );
      }
      if (this.#activeTabId !== command.tabId) {
        await this.#requestTabControl(command.tabId, { type: "activateTab" });
      }
      return;
    }
    if (command.type === "setTabMuted") {
      await this.#requestTabControl(command.tabId, {
        type: "setTabMuted", muted: command.muted
      });
      await this.#relayout();
      return;
    }
    const action: ChromiumRuntimeNativeTabAction = command.type === "activateTab"
      ? { type: "activateTab" }
      : command.type === "closeTab"
        ? { type: "closeTab" }
        : command.type === "hideTab"
          ? { type: "hideTab" }
          : { type: "moveTabToNewWindow" };
    await this.#requestTabControl(command.tabId, action);
  }

  #publishReloadCompletion(
    command: Extract<WindowsRuntimeHostTabCommand, { type: "reloadTab" }>
  ): void {
    if (
      this.#native.isDestroyed() ||
      command.windowGeneration !== this.#windowGeneration ||
      command.topologyRevision !== this.#topologyRevision ||
      command.lifecycleEpoch !== this.#currentLifecycleEpoch() ||
      !this.#tabs.some((tab) => tab.tabId === command.tabId && !tab.hidden)
    ) return;
    this.#advanceProjection();
    this.#publish();
  }

  #readNativeDividerPosition(
    command: WindowsRuntimeWorkspaceDividerPointerCommand
  ): number | null {
    if (!this.#readCursorScreenPoint || !this.#contentBounds ||
        this.#native.isDestroyed()) return null;
    const divider = this.#workspaceDividers.find((candidate) =>
      candidate.visible && candidate.tabId === command.tabId &&
      candidate.attemptGeneration === command.attemptGeneration &&
      candidate.dividerIndex === command.dividerIndex
    );
    if (!divider) return null;
    try {
      const cursor = this.#readCursorScreenPoint();
      const nativeBounds = this.#native.getContentBounds();
      if (![cursor.x, cursor.y, nativeBounds.x, nativeBounds.y,
        nativeBounds.width, nativeBounds.height].every(Number.isFinite) ||
        nativeBounds.width <= 0 || nativeBounds.height <= 0 ||
        cursor.x < nativeBounds.x || cursor.y < nativeBounds.y ||
        cursor.x >= nativeBounds.x + nativeBounds.width ||
        cursor.y >= nativeBounds.y + nativeBounds.height) return null;
      const localX = cursor.x - nativeBounds.x;
      const localY = cursor.y - nativeBounds.y;
      const raw = divider.axis === "vertical"
        ? (localX - this.#contentBounds.x) / this.#contentBounds.width
        : (localY - this.#contentBounds.y) / this.#contentBounds.height;
      return Math.max(0, Math.min(1, raw));
    } catch {
      return null;
    }
  }

  async #applyWorkspaceDividerCommand(
    command: WindowsRuntimeWorkspaceDividerPointerCommand,
    observedPosition: number | null = null
  ): Promise<void> {
    const divider = this.#workspaceDividers.find((candidate) =>
      candidate.visible && candidate.tabId === command.tabId &&
      candidate.attemptGeneration === command.attemptGeneration &&
      candidate.dividerIndex === command.dividerIndex
    );
    if (!divider || this.#windowGeneration < 1 || this.#topologyRevision < 1) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_DIVIDER_PROJECTION_STALE",
        "The native Windows divider no longer matches its exact Core projection."
      );
    }
    let gesture = this.#dividerGestures.get(command.gestureId);
    if (command.phase === "start") {
      if (gesture || command.pointerSequence !== 1 ||
          this.#dividerGestures.size >= 128 ||
          [...this.#dividerGestures.values()].some((candidate) =>
            candidate.tabId === command.tabId &&
            candidate.dividerIndex === command.dividerIndex
          )) {
        throw chromeError(
          "ELECTRON_WINDOWS_RUNTIME_DIVIDER_GESTURE_CONFLICT",
          "The native Windows divider already owns an exact pointer gesture."
        );
      }
      gesture = {
        attemptGeneration: command.attemptGeneration,
        dividerIndex: command.dividerIndex,
        gestureId: command.gestureId,
        lastPointerSequence: 0,
        tabId: command.tabId,
        topologyRevision: this.#topologyRevision
      };
      this.#dividerGestures.set(command.gestureId, gesture);
    } else if (!gesture ||
        gesture.tabId !== command.tabId ||
        gesture.attemptGeneration !== command.attemptGeneration ||
        gesture.dividerIndex !== command.dividerIndex ||
        command.pointerSequence !== gesture.lastPointerSequence + 1) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_DIVIDER_GESTURE_STALE",
        "The native Windows divider lost its gesture or pointer-sequence fence."
      );
    }
    const event: BrowserWorkspaceDividerPointerRecord = Object.freeze({
      eventId: randomUUID(),
      gestureId: command.gestureId,
      pointerSequence: command.pointerSequence,
      phase: command.phase,
      platform: "windows",
      hostIdentity: Object.freeze({
        kind: "windows",
        nativeHostId: this.#nativeHostId,
        hostGeneration: this.#hostGeneration
      }),
      windowId: this.#windowId,
      tabId: command.tabId,
      attemptGeneration: command.attemptGeneration,
      windowGeneration: this.#windowGeneration,
      topologyRevision: gesture!.topologyRevision,
      dividerIndex: command.dividerIndex,
      ...(command.phase === "move"
        ? { requestedPosition: observedPosition ?? command.requestedPosition }
        : {})
    });
    try {
      const receipt = await this.#requestWorkspaceDividerPointer(event);
      this.#validateWorkspaceDividerReceipt(event, receipt);
      // A newer Core projection can apply while this receipt is in flight; the
      // host fence is monotonic, exactly as projection admission enforces.
      this.#topologyRevision = Math.max(this.#topologyRevision, receipt.topologyRevision);
      if (receipt.status === "superseded" || receipt.status === "cancelled") gesture!.indicatorsRetired = true;
      gesture!.lastPointerSequence = command.pointerSequence;
      gesture!.topologyRevision = receipt.topologyRevision;
    } catch (error) {
      this.#dividerGestures.delete(command.gestureId);
      this.#paintResizeIndicators();
      throw error;
    }
    if (command.phase === "end" || command.phase === "cancel") {
      this.#dividerGestures.delete(command.gestureId);
    }
    this.#paintResizeIndicators();
  }

  #retireDividerGesture(gestureId: string): void {
    // A renderer that never sends its terminal event cannot grow this set.
    if (this.#retiredDividerGestures.size >= 128) {
      this.#retiredDividerGestures.delete(this.#retiredDividerGestures.values().next().value!);
    }
    this.#retiredDividerGestures.add(gestureId);
  }

  #paintResizeIndicators(): void {
    const active = [...this.#dividerGestures.values()].filter(gesture => !gesture.indicatorsRetired && !this.#endedIndicatorGestures.has(gesture.gestureId));
    const indicators = this.#workspaceDividers.filter((divider) =>
      divider.visible && divider.tabId === this.#activeTabId && active.some((gesture) =>
        gesture.tabId === divider.tabId && gesture.attemptGeneration === divider.attemptGeneration &&
        gesture.dividerIndex === divider.dividerIndex))
      .flatMap((divider) => divider.resizeIndicators ?? []);
    this.#resizeIndicators?.update(this.#native.isDestroyed() || this.#native.isMinimized() ? [] : indicators);
  }

  #validateWorkspaceDividerReceipt(
    event: BrowserWorkspaceDividerPointerRecord,
    receipt: BrowserWorkspaceDividerPointerReceiptRecord
  ): void {
    if (!isExactWorkspaceDividerReceipt(event, receipt)) {
      throw chromeError(
        receipt.failureCode ?? "ELECTRON_WINDOWS_RUNTIME_DIVIDER_RECEIPT_INVALID",
        "Core returned a mismatched Windows workspace-divider terminal receipt."
      );
    }
  }

  async #drainWorkspaceDividerGesturesNow(): Promise<void> {
    const failures: unknown[] = [];
    for (const gesture of [...this.#dividerGestures.values()]) {
      const event: BrowserWorkspaceDividerPointerRecord = Object.freeze({
        eventId: randomUUID(),
        gestureId: gesture.gestureId,
        pointerSequence: gesture.lastPointerSequence + 1,
        phase: "cancel",
        platform: "windows",
        hostIdentity: Object.freeze({
          kind: "windows",
          nativeHostId: this.#nativeHostId,
          hostGeneration: this.#hostGeneration
        }),
        windowId: this.#windowId,
        tabId: gesture.tabId,
        attemptGeneration: gesture.attemptGeneration,
        windowGeneration: this.#windowGeneration,
        topologyRevision: gesture.topologyRevision,
        dividerIndex: gesture.dividerIndex
      });
      try {
        const receipt = await this.#requestWorkspaceDividerPointer(event);
        this.#validateWorkspaceDividerReceipt(event, receipt);
        this.#topologyRevision = Math.max(
          this.#topologyRevision,
          receipt.topologyRevision
        );
      } catch (error) {
        failures.push(error);
      } finally {
        this.#dividerGestures.delete(gesture.gestureId);
      }
    }
    this.#paintResizeIndicators();
    if (failures.length > 0) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_DIVIDER_DRAIN_FAILED",
        "A Windows workspace-divider gesture reached a terminal stream failure."
      );
    }
  }

  #drivePendingPresentation(): void {
    const pending = this.#pending;
    if (!pending) return;
    const desired = pending.request.presentation;
    const current = nativePresentation(this.#native);
    if (desired === "fullscreen") {
      pending.expectedEvent = "enteredFullscreen";
      const submit = () => this.#setNativeFullscreen(true);
      if (pending.submitNative) pending.submitNative(pending.request, submit);
      else submit();
    } else if (current === "fullscreen") {
      pending.expectedEvent = "leftFullscreen";
      this.#setNativeFullscreen(false);
    } else if (desired === "maximized") {
      pending.expectedEvent = "maximized";
      if (pending.submitNative) pending.submitNative(pending.request, () => this.#native.maximize());
      else this.#native.maximize();
    } else {
      pending.expectedEvent = "unmaximized";
      this.#native.unmaximize();
    }
  }

  #setNativeFullscreen(fullscreen: boolean): void {
    if (fullscreen && !this.#native.isFullScreen()) this.#beforeEnterFullscreen?.();
    const focused = this.#native.isFocused();
    this.#native.setFullScreen(fullscreen);
    // Windows frame restoration can deactivate the foreground widget. Preserve
    // focus only within this synchronous native mutation; a later user blur or
    // a presentation change of a background host never authorizes activation.
    if (focused && !this.#native.isDestroyed() && !this.#native.isFocused()) {
      this.#native.focus();
    }
  }

  async #syncNativePresentation(): Promise<void> {
    if (!this.#native.isFullScreen()) this.#revealed = false;
    await this.#relayout();
    this.#advanceProjection();
    this.#publish();
  }

  #relayout(): Promise<void> {
    const observer = this.#layoutObserver;
    if (!observer) return Promise.resolve();
    const next = this.#layoutLane.then(observer);
    this.#layoutLane = next.catch(() => undefined);
    return next;
  }

  #advanceProjection(): void {
    if (this.#projectionRevision >= Number.MAX_SAFE_INTEGER) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_PROJECTION_EXHAUSTED",
        "The Windows toolbar projection revision is exhausted."
      );
    }
    this.#projectionRevision += 1;
  }

  #toolbarVisible(): boolean {
    return !this.#native.isFullScreen() || this.#alwaysShow || this.#revealed;
  }

  #currentLifecycleEpoch(): number {
    const epoch = this.#readLifecycleEpoch();
    if (!Number.isSafeInteger(epoch) || epoch < 1) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_LIFECYCLE_EPOCH_INVALID",
        "The Windows runtime host lost its application lifecycle fence."
      );
    }
    return epoch;
  }

  #publish(): void {
    for (const tabId of this.#slotLoads.keys()) {
      if (this.#tabs.length > 0 && !this.#tabs.some((tab) => tab.tabId === tabId)) this.#slotLoads.delete(tabId);
    }
    if (!this.#documentReady || !this.#contentBounds ||
        this.#windowGeneration < 1 || this.#topologyRevision < 1) return;
    const projection = Object.freeze({
      appearance: this.#appearance,
      alwaysHideTabCloseButton: this.#alwaysHideClose,
      activeTabId: this.#activeTabId,
      alwaysShowToolbarInFullScreen: this.#alwaysShow,
      contentBounds: this.#contentBounds,
      fullscreen: this.#native.isFullScreen(),
      lifecycleEpoch: this.#currentLifecycleEpoch(),
      moveTargets: this.#moveTargets,
      projectionRevision: this.#projectionRevision,
      tabs: this.#tabs,
      toolbarVisible: this.#toolbarVisible(),
      topologyRevision: this.#topologyRevision,
      windowGeneration: this.#windowGeneration,
      windowId: this.#windowId,
      windowMaximized: this.#native.isMaximized(),
      windowName: this.#windowName,
      workspaceBackground: this.#workspaceBackground,
      workspaceDividers: this.#workspaceDividers,
      workspaceSlotLoads: (this.#slotLoads.get(this.#activeTabId ?? "") ?? []).filter((slot) => slot.record.phase !== "ready")
    });
    if (!isWindowsRuntimeHostProjection(projection)) {
      throw chromeError(
        "ELECTRON_WINDOWS_RUNTIME_PROJECTION_INVALID",
        "The Windows host refused to publish malformed native geometry."
      );
    }
    this.tabDragGeometry.invalidate();
    this.#lastProjection = projection;
    this.#send(WINDOWS_RUNTIME_HOST_PROJECTION_CHANNEL, projection);
    this.#paintResizeIndicators();
  }

}
