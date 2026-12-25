import { describe, expect, it, vi } from "vitest";

import {
  CoreOwnedChromiumRuntimeActionBackend
} from "../src/electron/main/chromiumRuntimeActionBackend";
import type {
  AnyAuthenticatedChromiumRuntimeAction
} from "../src/electron/main/chromiumRuntimeActionController";
import type { ElectronCoreCommandPort } from
  "../src/electron/main/coreApiDispatcher";
import type { ChromiumRuntimeExecutorSnapshot } from
  "../src/electron/main/chromiumRuntimeEffectExecutor";
import type { MacosAppKitRuntimeHostFactoryPort } from
  "../src/electron/main/chromiumRuntimeHostFactory";
import type { MacosAppKitRendererActionPort } from
  "../src/electron/main/macosAppKitRuntimeEventBridge";
import type {
  AppKitRuntimeEventReceiptRecord,
  AppKitRuntimeHostObservationRecord,
  CoreAppSnapshotRecord,
  CoreCommand,
  RuntimeWindowPreferencesRecord,
  StateGameWindowRecord,
  SystemRuntimeOperationSummaryRecord
} from "../src/shared/generated";

const WINDOW_ID = "window-one";
const TAB_ID = "tab-one";
const TARGET_WINDOW_ID = "window-two";
const TARGET_TAB_ID = "tab-two";
const CAPTURED_AT = "2026-08-30T12:00:00.000Z";
const BOUNDS = { x: 100, y: 80, width: 900, height: 640 };
const WORK_AREA = { x: 0, y: 0, width: 1440, height: 900 };

const PRIOR_PREFERENCES: RuntimeWindowPreferencesRecord = {
  alwaysHideTabCloseButton: false,
  alwaysOnTop: false,
  alwaysShowToolbarInFullScreen: false,
  restoreGameWindowsOnStartup: true
};
const NEXT_PREFERENCES: RuntimeWindowPreferencesRecord = {
  alwaysHideTabCloseButton: true,
  alwaysOnTop: false,
  alwaysShowToolbarInFullScreen: true,
  restoreGameWindowsOnStartup: false
};
const FINAL_PREFERENCES: RuntimeWindowPreferencesRecord = {
  alwaysHideTabCloseButton: false,
  alwaysOnTop: false,
  alwaysShowToolbarInFullScreen: true,
  restoreGameWindowsOnStartup: false
};

function gameWindow(name = "Prior"): StateGameWindowRecord {
  return {
    id: WINDOW_ID,
    name,
    targetDisplay: { id: 41 },
    placement: {
      normalBounds: { ...BOUNDS },
      savedWorkArea: { ...WORK_AREA },
      presentation: "normal"
    },
    tabs: [{
      id: TAB_ID,
      tabType: "role",
      sourceId: "role-one",
      name: "Role one",
      roleSlots: [],
      hidden: false,
      audioMuted: false
    }],
    activeTabId: TAB_ID,
    createdAt: CAPTURED_AT,
    updatedAt: CAPTURED_AT
  };
}

function appSnapshot(saved: StateGameWindowRecord): CoreAppSnapshotRecord {
  return {
    revision: 1,
    stateRevision: 1,
    runtimeRevision: 1,
    state: {
      revision: 1,
      games: [],
      roles: [],
      launchWorkspaces: [],
      gameWindows: [structuredClone(saved)],
      macros: [],
      runtimeWindowPreferences: structuredClone(PRIOR_PREFERENCES)
    },
    browserRuntime: {
      windows: [],
      roles: [],
      tabs: [],
      workspaces: []
    },
    logicalWindows: [{
      windowId: WINDOW_ID,
      windowGeneration: 3,
      revision: 8,
      windowZoomFactor: 1,
      presentation: "normal",
      tabs: structuredClone(saved.tabs),
      ...(saved.activeTabId === undefined
        ? {}
        : { activeTabId: saved.activeTabId })
    }],
    roleStatuses: [],
    macroStatuses: []
  };
}

function nativeSnapshot(saved = gameWindow()): {
  windows: Array<ChromiumRuntimeExecutorSnapshot["windows"][number]>;
  tabs: [];
  roles: [];
  webSurfaces: [];
} {
  return {
    windows: [{
      windowId: WINDOW_ID,
      activeTabId: saved.activeTabId ?? "",
      tabIds: saved.tabs.map((tab) => tab.id),
      displayId: 41,
      bounds: { ...BOUNDS },
      visible: true,
      focused: true,
      presentation: "normal",
      windowGeneration: 3,
      topologyRevision: 8
    }],
    tabs: [],
    roles: [],
    webSurfaces: []
  };
}

function operationSummary(
  operationId: string
): SystemRuntimeOperationSummaryRecord {
  return {
    acceptedAt: CAPTURED_AT,
    capturedAt: CAPTURED_AT,
    completionPolicy: "eventBound",
    platform: "windows",
    subsystem: "presentation",
    status: "applied",
    stage: "visibilityApplied",
    completionScope: "nativeAcknowledgement",
    operationId,
    trigger: "embeddedWindowVisibility",
    elapsedMs: 0,
    windowId: WINDOW_ID,
    windowGeneration: 3,
    revision: 8,
    topologyRevision: 8
  };
}

function action(
  intentId: string,
  adapterSequence: number,
  value: AnyAuthenticatedChromiumRuntimeAction["action"]
): AnyAuthenticatedChromiumRuntimeAction {
  return {
    intentId,
    adapterSequence,
    rendererInstanceId: "renderer-one",
    rendererGeneration: 1,
    action: value
  } as AnyAuthenticatedChromiumRuntimeAction;
}

class BackendHarness {
  saved = gameWindow();
  preferences = structuredClone(PRIOR_PREFERENCES);
  snapshot = appSnapshot(this.saved);
  native = nativeSnapshot();
  readonly commands: CoreCommand[] = [];
  failNameCompensation = false;
  failPreferencesCompensation = false;
  retireLeavesSource = false;
  quickAccessOrigin: string | null = null;
  readonly captureHostObservations = vi.fn((windowIds: readonly string[]) =>
    windowIds.map(() => this.observation())
  );
  readonly applyWindowName = vi.fn((
    identity: AppKitRuntimeHostObservationRecord["identity"],
    name: string
  ) => ({ identity, name }));
  readonly applyWindowPreferences = vi.fn(
    async (_preferences: RuntimeWindowPreferencesRecord) => undefined
  );
  readonly quarantineHost = vi.fn();
  readonly applyWindowsWindowName = vi.fn((_windowId: string, name: string) => name);
  readonly setWindowVisibility = vi.fn(async (
    _hosts: readonly AppKitRuntimeHostObservationRecord[],
    _visible: boolean
  ) => this.appKitReceipt());
  readonly openEmptySavedWindow = vi.fn(async (_windowId: string) => {
    this.#restoreExactWindow();
  });
  readonly restoreSavedWindows = vi.fn(async (
    _input: { scope: "window"; windowId: string } |
      { scope: "all" | "last-visible" }
  ) => {
    this.#restoreExactWindow();
  });
  readonly showSavedWindow = vi.fn(async (windowId: string) => {
    const snapshot = await this.invoke({ type: "runtimeTopologySnapshot" }) as
      CoreAppSnapshotRecord;
    if (!snapshot.logicalWindows.some((window) => window.windowId === windowId)) {
      const dormant = snapshot.state.gameWindows.find(
        (window) => window.id === windowId
      );
      if (dormant?.tabs.length === 0) {
        await this.openEmptySavedWindow(windowId);
      } else if (dormant) {
        await this.restoreSavedWindows({ scope: "window", windowId });
      }
    }
    await this.invoke({ type: "embeddedWindowsShow", windowId });
  });
  readonly discardSavedWindows = vi.fn(async () => undefined);

  constructor(readonly platform: "darwin" | "win32") {}

  #restoreExactWindow(): void {
    this.snapshot = appSnapshot(this.saved);
    this.native = nativeSnapshot(this.saved);
  }

  readonly invoke = async (command: CoreCommand): Promise<unknown> => {
    this.commands.push(structuredClone(command));
    switch (command.type) {
      case "runtimeTopologySnapshot":
        this.snapshot.state.gameWindows = [structuredClone(this.saved)];
        return structuredClone(this.snapshot);
      case "gameWindowGet":
        return structuredClone(this.saved);
      case "gameWindowSaveConfiguration":
        if (
          this.failNameCompensation &&
          command.input.name === "Prior"
        ) {
          throw new Error("Core name compensation failed");
        }
        this.saved = {
          ...this.saved,
          ...(command.input.name === undefined ? {} : { name: command.input.name }),
          ...(command.input.targetDisplay === undefined
            ? {}
            : { targetDisplay: structuredClone(command.input.targetDisplay) }),
          ...(command.input.placement === undefined
            ? {}
            : { placement: structuredClone(command.input.placement) }),
          ...(command.input.tabs === undefined
            ? {}
            : { tabs: structuredClone(command.input.tabs) }),
          ...(command.input.activeTabId === undefined
            ? {}
            : command.input.activeTabId === null
              ? { activeTabId: undefined }
              : { activeTabId: command.input.activeTabId }),
          updatedAt: CAPTURED_AT
        };
        return structuredClone(this.saved);
      case "runtimeWindowPreferencesGet":
        return structuredClone(this.preferences);
      case "runtimeWindowPreferencesReplace":
        if (
          this.failPreferencesCompensation &&
          command.preferences.alwaysHideTabCloseButton ===
            PRIOR_PREFERENCES.alwaysHideTabCloseButton
        ) {
          throw new Error("Core preferences compensation failed");
        }
        this.preferences = structuredClone(command.preferences);
        return structuredClone(this.preferences);
      case "embeddedWindowVisibility":
        return operationSummary(command.operationId);
      case "embeddedTabActivate":
        return operationSummary(command.operationId);
      case "embeddedTabMove": {
        const source = this.snapshot.logicalWindows.find(
          (window) => window.windowId === command.sourceWindowId
        );
        const target = this.snapshot.logicalWindows.find(
          (window) => window.windowId === command.targetWindowId
        );
        if (!source || !target) throw new Error("Move window is missing");
        const sourceIndex = source.tabs.findIndex(
          (tab) => tab.id === command.tabId
        );
        if (sourceIndex < 0) throw new Error("Move tab is missing");
        const [moved] = source.tabs.splice(sourceIndex, 1);
        target.tabs.push(moved!);
        source.activeTabId = source.tabs[0]?.id;
        target.activeTabId = moved!.id;
        source.revision += 1;
        target.revision += 1;
        this.native.windows = this.native.windows.map((window) => {
          if (window.windowId === source.windowId) {
            return {
              ...window,
              activeTabId: source.activeTabId ?? "",
              tabIds: source.tabs.map((tab) => tab.id),
              topologyRevision: source.revision
            };
          }
          if (window.windowId === target.windowId) {
            return {
              ...window,
              activeTabId: target.activeTabId ?? "",
              tabIds: target.tabs.map((tab) => tab.id),
              topologyRevision: target.revision
            };
          }
          return window;
        });
        return {
          ...operationSummary(command.operationId),
          windowId: target.windowId,
          windowGeneration: target.windowGeneration,
          revision: target.revision,
          topologyRevision: target.revision
        };
      }
      case "embeddedWindowRetireProvision":
        if (!this.retireLeavesSource) {
          this.snapshot.logicalWindows = this.snapshot.logicalWindows.filter(
            (window) => window.windowId !== command.windowId
          );
          this.native.windows = this.native.windows.filter(
            (window) => window.windowId !== command.windowId
          );
        }
        return operationSummary(command.operationId);
      case "embeddedTabStop":
      case "browserWindowStop":
        return undefined;
      case "browserWindowCloseAdmit":
        return structuredClone(command.request);
      case "embeddedWindowsShow":
        return structuredClone(this.snapshot.browserRuntime);
      default:
        throw new Error("Unexpected Core command: " + command.type);
    }
  };

  backend(): CoreOwnedChromiumRuntimeActionBackend {
    const appKit = this.platform === "darwin"
      ? {
          factory: {
            nativeHostKind: "rust-napi-appkit",
            captureHostObservations: this.captureHostObservations,
            applyWindowName: this.applyWindowName,
            applyWindowPreferences: this.applyWindowPreferences,
            quarantineHost: this.quarantineHost
          } as unknown as MacosAppKitRuntimeHostFactoryPort,
          events: {
            setWindowVisibility: this.setWindowVisibility
          } as unknown as MacosAppKitRendererActionPort
        }
      : undefined;
    return new CoreOwnedChromiumRuntimeActionBackend({
      platform: this.platform,
      core: { invoke: this.invoke } as unknown as ElectronCoreCommandPort,
      readNativeSnapshot: () => structuredClone(this.native),
      savedWindows: {
        show: this.showSavedWindow,
        openEmpty: this.openEmptySavedWindow,
        restore: this.restoreSavedWindows,
        discard: this.discardSavedWindows
      },
      newWindowMoves: {
        moveTabToNewWindow: vi.fn(async () => ({
          targetWindowId: WINDOW_ID,
          receipt: operationSummary("move-new")
        }))
      },
      quickAccess: {
        consumePending: vi.fn(() => null),
        present: vi.fn(async () => false),
        resolve: vi.fn(async () => this.quickAccessOrigin)
      },
      windowPreferences: {
        applyWindowPreferences: async (preferences) => {
          await this.applyWindowPreferences(preferences);
        }
      },
      ...(appKit === undefined ? {} : { appKit }),
      ...(this.platform === "win32"
        ? { windowsChrome: { applyWindowName: this.applyWindowsWindowName } }
        : {})
    });
  }

  observation(): AppKitRuntimeHostObservationRecord {
    return {
      identity: {
        logicalWindowId: WINDOW_ID,
        launchGeneration: "launch-one",
        nativeGeneration: 1
      },
      windowGeneration: 3,
      topologyRevision: 8,
      contentBounds: { x: 0, y: 40, width: 900, height: 600 },
      normalBounds: { ...BOUNDS },
      savedWorkArea: { ...WORK_AREA },
      targetDisplay: { id: 41 },
      presentation: "normal",
      focused: true,
      minimized: false,
      visible: true
    };
  }

  appKitReceipt(): AppKitRuntimeEventReceiptRecord {
    return {
      eventId: "appkit-event",
      adapterSequence: 1,
      status: "applied",
      topologyCommitted: true,
      nativeApplied: true,
      windowGeneration: 3,
      topologyRevision: 8
    };
  }
}

function addMoveTarget(harness: BackendHarness): void {
  const targetTab = {
    ...structuredClone(harness.saved.tabs[0]!),
    id: TARGET_TAB_ID,
    sourceId: "role-two",
    name: "Role two"
  };
  harness.snapshot.logicalWindows.push({
    windowId: TARGET_WINDOW_ID,
    windowGeneration: 4,
    revision: 9,
    windowZoomFactor: 1,
    presentation: "normal",
    tabs: [targetTab],
    activeTabId: TARGET_TAB_ID
  });
  harness.native.windows.push({
    windowId: TARGET_WINDOW_ID,
    activeTabId: TARGET_TAB_ID,
    tabIds: [TARGET_TAB_ID],
    displayId: 41,
    bounds: { ...BOUNDS, x: 180 },
    visible: true,
    focused: false,
    presentation: "normal",
    windowGeneration: 4,
    topologyRevision: 9
  });
}

describe("Core-owned Chromium runtime action backend", () => {
  it("admits Windows stop during a newer Core presentation revision", async () => {
    const harness = new BackendHarness("win32");
    harness.snapshot.logicalWindows[0]!.revision = 9;
    const result = await harness.backend().execute(action("stop-loading", 1, {
      type: "stopGameWindowTab", tabId: TAB_ID
    }));
    expect(result.status).toBe("applied");
    expect(harness.commands).toContainEqual(expect.objectContaining({
      type: "embeddedTabStop",
      request: expect.objectContaining({
        tabId: TAB_ID, sourceWindowId: WINDOW_ID, sourceWindowGeneration: 3
      })
    }));
  });

  it("closes a Windows game window whose tab is still loading", async () => {
    const harness = new BackendHarness("win32");
    harness.snapshot.logicalWindows[0]!.revision = 9;
    const result = await harness.backend().execute(action("close-loading", 1, {
      type: "stopGameWindow", windowId: WINDOW_ID
    }));
    expect(result.status).toBe("applied");
    expect(harness.commands).toContainEqual(expect.objectContaining({
      type: "browserWindowStop",
      request: expect.objectContaining({
        windowId: WINDOW_ID, windowGeneration: 3, topologyRevision: 9, tabIds: [TAB_ID]
      })
    }));
  });

  it.each(["generation", "membership", "uninitialized", "native-ahead"])(
    "rejects Windows loading stop with %s mismatch",
    async (mismatch) => {
      const harness = new BackendHarness("win32");
      const native = harness.native.windows[0]!;
      harness.native = { ...harness.native, windows: [{
        ...native,
        ...(mismatch === "generation" ? { windowGeneration: 4 }
          : mismatch === "membership" ? { tabIds: ["another-tab"] }
            : { topologyRevision: mismatch === "uninitialized" ? 0 : 9 })
      }] };
      await expect(harness.backend().execute(action("stop-stale", 1, {
        type: "stopGameWindowTab", tabId: TAB_ID
      }))).rejects.toMatchObject({ code: "ELECTRON_CHROMIUM_RUNTIME_ACTION_WINDOW_STALE" });
      expect(harness.commands.some((command) => command.type === "embeddedTabStop")).toBe(false);
    }
  );

  it("projects a macOS name through exact AppKit and replays idempotently", async () => {
    const harness = new BackendHarness("darwin");
    const backend = harness.backend();
    const update = action("update-name", 1, {
      type: "updateGameWindow",
      windowId: WINDOW_ID,
      input: { name: "Renamed" }
    });

    const first = await backend.execute(update);
    const duplicate = await backend.execute(update);

    expect(first).toMatchObject({
      status: "applied",
      value: { id: WINDOW_ID, name: "Renamed" }
    });
    expect(duplicate.status).toBe("duplicate");
    expect(harness.applyWindowName).toHaveBeenCalledOnce();
    expect(harness.applyWindowName).toHaveBeenCalledWith(
      harness.observation().identity,
      "Renamed"
    );
  });

  it("shows a renamed Game Window on its live Windows control bar", async () => {
    const harness = new BackendHarness("win32");
    const backend = harness.backend();
    const update = action("update-name", 1, {
      type: "updateGameWindow",
      windowId: WINDOW_ID,
      input: { name: "Renamed" }
    });

    const first = await backend.execute(update);
    const duplicate = await backend.execute(update);

    expect(first).toMatchObject({
      status: "applied",
      value: { id: WINDOW_ID, name: "Renamed" }
    });
    expect(duplicate.status).toBe("duplicate");
    expect(harness.applyWindowsWindowName).toHaveBeenCalledOnce();
    expect(harness.applyWindowsWindowName)
      .toHaveBeenCalledWith(WINDOW_ID, "Renamed");
  });

  it("compensates Core when the Windows control bar rejects a name", async () => {
    const harness = new BackendHarness("win32");
    harness.applyWindowsWindowName.mockImplementationOnce(() => {
      throw new Error("control bar name rejected");
    });

    await expect(harness.backend().execute(action("update-name-fails", 1, {
      type: "updateGameWindow",
      windowId: WINDOW_ID,
      input: { name: "Renamed" }
    }))).rejects.toThrow("control bar name rejected");

    expect(harness.saved.name).toBe("Prior");
  });

  it("reports an indeterminate Windows name when compensation fails", async () => {
    const harness = new BackendHarness("win32");
    harness.failNameCompensation = true;
    harness.applyWindowsWindowName.mockImplementationOnce(() => {
      throw new Error("control bar name rejected");
    });

    await expect(harness.backend().execute(action("update-name-stuck", 1, {
      type: "updateGameWindow",
      windowId: WINDOW_ID,
      input: { name: "Renamed" }
    }))).rejects.toMatchObject({
      code: "ELECTRON_WINDOWS_RUNTIME_WINDOW_NAME_COMPENSATION_FAILED"
    });
  });
  it("compensates Core when AppKit rejects the dynamic window name", async () => {
    const harness = new BackendHarness("darwin");
    harness.applyWindowName.mockImplementationOnce(() => {
      throw new Error("native name rejected");
    });

    await expect(harness.backend().execute(action("update-name-fails", 1, {
      type: "updateGameWindow",
      windowId: WINDOW_ID,
      input: { name: "Renamed" }
    }))).rejects.toThrow("native name rejected");

    expect(harness.saved.name).toBe("Prior");
    expect(harness.quarantineHost).not.toHaveBeenCalled();
  });

  it("quarantines AppKit when name compensation cannot terminalize", async () => {
    const harness = new BackendHarness("darwin");
    harness.failNameCompensation = true;
    harness.applyWindowName.mockImplementationOnce(() => {
      throw new Error("native name rejected");
    });

    await expect(harness.backend().execute(action("update-name-indeterminate", 1, {
      type: "updateGameWindow",
      windowId: WINDOW_ID,
      input: { name: "Renamed" }
    }))).rejects.toMatchObject({
      code: "ELECTRON_MACOS_APPKIT_WINDOW_NAME_COMPENSATION_FAILED"
    });
    expect(harness.quarantineHost).toHaveBeenCalledOnce();
  });

  it("restores prior dynamic preferences after native apply fails", async () => {
    const harness = new BackendHarness("darwin");
    harness.applyWindowPreferences.mockImplementationOnce(() => {
      throw new Error("native preferences rejected");
    });

    await expect(harness.backend().execute(action("update-preferences", 1, {
      type: "updateRuntimeWindowPreferences",
      preferences: NEXT_PREFERENCES
    }))).rejects.toThrow("native preferences rejected");

    expect(harness.preferences).toEqual(PRIOR_PREFERENCES);
    expect(harness.applyWindowPreferences).toHaveBeenNthCalledWith(
      1,
      NEXT_PREFERENCES
    );
    expect(harness.applyWindowPreferences).toHaveBeenNthCalledWith(
      2,
      PRIOR_PREFERENCES
    );
  });

  it("updates macOS preferences with no live host and captures no unsafe IDs", async () => {
    const harness = new BackendHarness("darwin");
    harness.native.windows = [];

    const receipt = await harness.backend().execute(action("preferences-empty", 1, {
      type: "updateRuntimeWindowPreferences",
      preferences: NEXT_PREFERENCES
    }));

    expect(receipt.value).toEqual(NEXT_PREFERENCES);
    expect(harness.captureHostObservations).not.toHaveBeenCalled();
    expect(harness.applyWindowPreferences).toHaveBeenCalledWith(NEXT_PREFERENCES);
  });

  it("serializes renderer and native preference intents around one Core projection lane", async () => {
    const harness = new BackendHarness("win32");
    const backend = harness.backend();
    let started!: () => void;
    let release!: () => void;
    const nativeStarted = new Promise<void>((resolve) => { started = resolve; });
    const nativeRelease = new Promise<void>((resolve) => { release = resolve; });
    harness.applyWindowPreferences.mockImplementationOnce(async () => {
      started();
      await nativeRelease;
    });

    const first = backend.execute(action("preferences-first", 1, {
      type: "updateRuntimeWindowPreferences",
      preferences: NEXT_PREFERENCES
    }));
    await nativeStarted;
    const second = backend.execute(action("preferences-final", 2, {
      type: "updateRuntimeWindowPreferences",
      preferences: FINAL_PREFERENCES
    }));
    await Promise.resolve();
    expect(harness.commands.filter(
      (command) => command.type === "runtimeWindowPreferencesReplace"
    )).toHaveLength(1);

    release();
    await expect(first).resolves.toMatchObject({ value: NEXT_PREFERENCES });
    await expect(second).resolves.toMatchObject({ value: FINAL_PREFERENCES });
    expect(harness.preferences).toEqual(FINAL_PREFERENCES);
    expect(harness.applyWindowPreferences.mock.calls.map(([preferences]) => preferences))
      .toEqual([NEXT_PREFERENCES, FINAL_PREFERENCES]);
  });

  it("routes Windows visibility through exact Core fences and rejects stale native state", async () => {
    const harness = new BackendHarness("win32");
    const backend = harness.backend();

    const receipt = await backend.execute(action("hide-window", 1, {
      type: "hideGameWindow",
      windowId: WINDOW_ID
    }));
    expect(receipt).toMatchObject({
      status: "applied",
      value: { stage: "visibilityApplied" }
    });
    expect(harness.commands).toContainEqual({
      type: "embeddedWindowVisibility",
      operationId: "hide-window",
      windowId: WINDOW_ID,
      windowGeneration: 3,
      topologyRevision: 8,
      visible: false
    });

    harness.native.windows[0] = {
      ...harness.native.windows[0]!,
      topologyRevision: 7
    };
    await expect(backend.execute(action("hide-window-stale", 2, {
      type: "hideGameWindow",
      windowId: WINDOW_ID
    }))).rejects.toMatchObject({
      code: "ELECTRON_CHROMIUM_RUNTIME_ACTION_WINDOW_STALE"
    });
  });

  it.each(["darwin", "win32"] as const)(
    "restores a %s dormant saved window through the existing exact transaction",
    async (platform) => {
      const harness = new BackendHarness(platform);
      harness.snapshot.logicalWindows = [];
      harness.native.windows = [];
      const backend = harness.backend();
      const show = action("show-saved-window", 1, {
        type: "showGameWindow",
        windowId: WINDOW_ID
      });

      const first = await backend.execute(show);
      const replay = await backend.execute(show);

      expect(first).toMatchObject({ status: "applied", value: undefined });
      expect(replay.status).toBe("duplicate");
      expect(harness.restoreSavedWindows).toHaveBeenCalledOnce();
      expect(harness.restoreSavedWindows).toHaveBeenCalledWith({
        scope: "window",
        windowId: WINDOW_ID
      });
      expect(harness.commands).toContainEqual({
        type: "embeddedWindowsShow",
        windowId: WINDOW_ID
      });
      expect(harness.setWindowVisibility).not.toHaveBeenCalled();
    }
  );

  it.each(["darwin", "win32"] as const)(
    "registers a %s empty dormant saved window before native presentation",
    async (platform) => {
      const harness = new BackendHarness(platform);
      harness.saved = { ...harness.saved, tabs: [], activeTabId: undefined };
      harness.snapshot.logicalWindows = [];
      harness.native.windows = [];

      await harness.backend().execute(action("show-empty-saved-window", 1, {
        type: "showGameWindow",
        windowId: WINDOW_ID
      }));

      expect(harness.openEmptySavedWindow).toHaveBeenCalledOnce();
      expect(harness.openEmptySavedWindow).toHaveBeenCalledWith(WINDOW_ID);
      expect(harness.restoreSavedWindows).not.toHaveBeenCalled();
      expect(harness.commands).toContainEqual({
        type: "embeddedWindowsShow",
        windowId: WINDOW_ID
      });
      expect(harness.setWindowVisibility).not.toHaveBeenCalled();
    }
  );

  it("routes macOS visibility only through the privileged AppKit event lane", async () => {
    const harness = new BackendHarness("darwin");

    await harness.backend().execute(action("hide-appkit", 1, {
      type: "hideGameWindow",
      windowId: WINDOW_ID
    }));

    expect(harness.setWindowVisibility).toHaveBeenCalledWith(
      [harness.observation()],
      false
    );
    expect(harness.commands.some(
      (command) => command.type === "embeddedWindowVisibility"
    )).toBe(false);
  });

  it("retires an exact source window after its last tab moves away", async () => {
    const harness = new BackendHarness("win32");
    addMoveTarget(harness);

    const receipt = await harness.backend().execute(action("move-last-tab", 1, {
      type: "moveGameWindowTab",
      tabId: TAB_ID,
      windowId: TARGET_WINDOW_ID
    }));

    expect(receipt).toMatchObject({
      status: "applied",
      value: { status: "applied", windowId: TARGET_WINDOW_ID }
    });
    expect(harness.commands).toContainEqual({
      type: "embeddedWindowRetireProvision",
      operationId: "move-last-tab:retire-empty-source",
      windowId: WINDOW_ID,
      windowGeneration: 3,
      topologyRevision: 9
    });
    expect(harness.snapshot.logicalWindows.map((window) => window.windowId))
      .toEqual([TARGET_WINDOW_ID]);
    expect(harness.native.windows.map((window) => window.windowId))
      .toEqual([TARGET_WINDOW_ID]);
    expect(harness.snapshot.logicalWindows[0]!.tabs.map((tab) => tab.id))
      .toEqual([TARGET_TAB_ID, TAB_ID]);
  });

  it("retains a terminal indeterminate receipt when empty-source retirement fails", async () => {
    const harness = new BackendHarness("win32");
    addMoveTarget(harness);
    harness.retireLeavesSource = true;
    const backend = harness.backend();
    const move = action("move-retire-fails", 1, {
      type: "moveGameWindowTab",
      tabId: TAB_ID,
      windowId: TARGET_WINDOW_ID
    });

    const receipt = await backend.execute(move);
    const duplicate = await backend.execute(move);

    expect(receipt).toMatchObject({
      status: "applied",
      value: {
        status: "indeterminate",
        stage: "moveEmptySourceRetireIndeterminate",
        failureCode:
          "ELECTRON_CHROMIUM_MOVE_EMPTY_SOURCE_RETIRE_INDETERMINATE"
      }
    });
    expect(duplicate.status).toBe("duplicate");
    expect(harness.commands.filter(
      (command) => command.type === "embeddedTabMove"
    )).toHaveLength(1);
  });

  it("restores a cancelled Quick Access origin through the same exact lane", async () => {
    const harness = new BackendHarness("win32");
    harness.quickAccessOrigin = TAB_ID;

    await harness.backend().execute(action("resolve-quick-access", 1, {
      type: "resolveQuickAccessRequest",
      requestId: "quick-one",
      resolution: "cancel"
    }));

    expect(harness.commands).toContainEqual({
      type: "embeddedTabActivate",
      operationId: "resolve-quick-access:restore-quick-access-origin",
      tabId: TAB_ID,
      windowId: WINDOW_ID,
      windowGeneration: 3,
      topologyRevision: 8
    });
    expect(harness.commands).toContainEqual({
      type: "embeddedWindowsShow",
      windowId: WINDOW_ID
    });
  });
});
