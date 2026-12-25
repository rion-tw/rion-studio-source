import { describe, expect, it, vi } from "vitest";

import type {
  DisplayTopologySnapshotRecord,
  GameBrowserSettingsRecord,
  MacroRunStatus,
  SourceWindowMemoryRecord
} from "../src/shared/generated";
import { DEFAULT_GAME_BROWSER_SETTINGS } from "../src/shared/browserFonts";
import { isChromiumRolePagePresentationMessage } from
  "../src/electron/ipc/chromiumRolePagePresentationProtocol";
import { ChromiumRolePagePresentation } from "../src/electron/main/chromiumRolePagePresentation";
import { createElectronRolePagePresentation } from "../src/electron/main/electronRolePagePresentationComposition";
import { rememberedLaunchGeometry } from "../src/electron/main/chromiumRuntimeLaunchMemory";
import { fitMainWindowMemory, trackMainWindowMemory } from "../src/electron/main/electronMainWindowMemory";
import type { ChromiumRuntimeExecutorSnapshot } from "../src/electron/main/chromiumRuntimeSnapshot";
import { assembleZoomIndicatorScript, installChromiumRolePagePresentation } from
  "../src/electron/preload/installChromiumRolePagePresentation";

function snapshot(): ChromiumRuntimeExecutorSnapshot {
  return {
    windows: [{ windowId: "window-1", activeTabId: "tab-1" }],
    tabs: [],
    roles: [
      { roleId: "role-a", tabId: "tab-1", windowId: "window-1", generation: 3, ownerGeneration: 1, zoomFactor: 1.1 },
      { roleId: "role-b", tabId: "tab-1", windowId: "window-1", generation: 4, ownerGeneration: 1, zoomFactor: 1 },
      { roleId: "role-c", tabId: "tab-2", windowId: "window-1", generation: 5, ownerGeneration: 1 }
    ],
    webSurfaces: []
  } as unknown as ChromiumRuntimeExecutorSnapshot;
}

function presenter() {
  const send = vi.fn((_roleId: string, _generation: number, _message: unknown) => true);
  return { send, presentation: new ChromiumRolePagePresentation({ send, snapshot }) };
}

describe("Chromium role page presentation", () => {
  it("shows a window zoom only on the active tab's role surfaces", () => {
    const { send, presentation } = presenter();
    presentation.showWindowZoom("window-1", 1.05);
    expect(send.mock.calls).toEqual([
      ["role-a", 3, { type: "zoomIndicator", label: "105%" }],
      ["role-b", 4, { type: "zoomIndicator", label: "105%" }]
    ]);
  });

  it("shows a role zoom from the exact surface's committed factor", () => {
    const { send, presentation } = presenter();
    presentation.showRoleZoom("role-a", 3);
    presentation.showRoleZoom("role-a", 99);
    expect(send.mock.calls).toEqual([["role-a", 3, { type: "zoomIndicator", label: "110%" }]]);
    for (const [, , message] of send.mock.calls) {
      expect(isChromiumRolePagePresentationMessage(message)).toBe(true);
    }
  });

  it("broadcasts effect settings only when their runtime projection changes", () => {
    const { send, presentation } = presenter();
    expect(presentation.effectsForDocumentStart()).toEqual({
      enabled: false, brightness: 1, dimBrightSkills: false, hideHitEffects: false, density: 1
    });
    const enabled: GameBrowserSettingsRecord = {
      ...DEFAULT_GAME_BROWSER_SETTINGS,
      effects: { enabled: true, level: "heavy", dimBrightSkills: true, hideHitEffects: false, density: 50 }
    };
    presentation.observeGameBrowserSettings(enabled);
    presentation.observeGameBrowserSettings({ ...enabled });
    expect(presentation.effectsForDocumentStart()).toEqual({
      enabled: true, brightness: 0.08, dimBrightSkills: true, hideHitEffects: false, density: 0.5
    });
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[0]![2]).toEqual({ type: "effects", settings: presentation.effectsForDocumentStart() });
  });

  it("limits background drawing except for macro roles and roles kept at full speed", () => {
    const { send, presentation } = presenter();
    const limit = (rate: 0 | 30 | 15 | 10) => presentation.observeGameBrowserSettings(
      { ...DEFAULT_GAME_BROWSER_SETTINGS, backgroundFrameRate: rate });
    const run = (roleId: string, state: "running" | "recovering" | "stopping" | "failed") =>
      ({ roleId, macroId: "macro", state }) as MacroRunStatus;
    const delivered = () => {
      const calls = send.mock.calls.map(([roleId, generation, message]) => {
        expect(isChromiumRolePagePresentationMessage(message)).toBe(true);
        return [roleId, generation, (message as { limit: number }).limit];
      });
      send.mockClear();
      return calls;
    };
    expect(presentation.frameRateForDocumentStart("role-a")).toBe(0);
    presentation.observeRolePages([{ roleId: "role-c", fullFrameRate: true }]);
    expect(delivered()).toEqual([]);
    limit(15);
    expect(delivered()).toEqual([["role-a", 3, 15], ["role-b", 4, 15]]);
    presentation.observeMacroStatuses([run("role-b", "running"), run("role-a", "failed")]);
    expect(delivered()).toEqual([["role-b", 4, 0]]);
    expect(presentation.frameRateForDocumentStart("role-b")).toBe(0);
    presentation.observeMacroStatuses([run("role-b", "stopping")]);
    expect(delivered()).toEqual([]);
    presentation.observeMacroStatuses([]);
    presentation.observeRolePages([]);
    expect(delivered()).toEqual([["role-b", 4, 15], ["role-c", 5, 15]]);
    limit(0);
    expect(delivered()).toHaveLength(3);
    for (const message of [{ type: "frameRate", limit: 24 }, { type: "frameRate", limit: 15, extra: 1 }]) {
      expect(isChromiumRolePagePresentationMessage(message)).toBe(false);
    }
  });
});

describe("role page presentation composition", () => {
  it("answers each page with its own role's effects and rereads roles only when they change", async () => {
    const own = { enabled: true, level: "hidden", dimBrightSkills: false, hideHitEffects: true, density: 25 };
    let roleEffects: unknown[] = [];
    let emit: (event: unknown) => void = () => undefined;
    const listeners = new Map<string, (event: { sender?: unknown; returnValue: unknown }) => void>();
    const invoke = vi.fn(async ({ type }: { type: string }) =>
      type === "rolePageProjectionsList" ? roleEffects : DEFAULT_GAME_BROWSER_SETTINGS);
    const pages = new Map(["role-a", "role-b", "role-c"].map((roleId) => [roleId, { send: vi.fn() }]));
    const composition = createElectronRolePagePresentation({
      core: {
        invoke,
        subscribeCoreEvents: (listener: typeof emit) => { emit = listener; return () => undefined; }
      } as never,
      ipcMain: { on: (channel, listener) => listeners.set(channel, listener), removeListener: vi.fn() },
      snapshot
    });
    composition.bootstrapPort.attachSurfaces({
      activePageContents: (roleId: string) => pages.get(roleId) ?? null,
      roleForContents: (contents: unknown) =>
        [...pages].find(([, page]) => page === contents)?.[0] ?? null
    } as never);
    const effectsFor = (roleId: string) => {
      const event = { sender: pages.get(roleId), returnValue: undefined as unknown };
      listeners.get("rion-studio:role-game-effects-sync")!(event);
      return (event.returnValue as { effects: { brightness: number } }).effects;
    };
    await composition.start();
    expect(effectsFor("role-a").brightness).toBe(1);
    roleEffects = [{ roleId: "role-a", effects: own, fullFrameRate: false }];
    emit({ type: "stateChanged", changedCollections: ["macros"] });
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(3));
    expect(effectsFor("role-a").brightness).toBe(1);
    emit({ type: "stateChanged", changedCollections: ["roles"] });
    await vi.waitFor(() => expect(effectsFor("role-a")).toEqual({
      enabled: true, brightness: 0, dimBrightSkills: false, hideHitEffects: true, density: 0.25
    }));
    expect(effectsFor("role-b").brightness).toBe(1);
    expect(pages.get("role-a")!.send).toHaveBeenCalledExactlyOnceWith(
      expect.any(String), { type: "effects", settings: effectsFor("role-a") }
    );
    expect(pages.get("role-b")!.send).not.toHaveBeenCalled();
    roleEffects = [];
    emit({ type: "stateChanged", changedCollections: ["roles"] });
    await vi.waitFor(() => expect(effectsFor("role-a").brightness).toBe(1));
    composition.dispose();
  });

  it("logs the effect projection a session starts with and each later change", async () => {
    let settings: GameBrowserSettingsRecord = DEFAULT_GAME_BROWSER_SETTINGS;
    let emit: (event: { type: string; changedCollections: string[] }) => void = () => undefined;
    const log = vi.fn();
    const composition = createElectronRolePagePresentation({
      core: {
        invoke: ({ type }: { type: string }) => Promise.resolve(type === "rolePageProjectionsList" ? [] : settings),
        subscribeCoreEvents: (listener: typeof emit) => { emit = listener; return () => undefined; }
      } as never,
      ipcMain: { on: vi.fn(), removeListener: vi.fn() },
      snapshot: () => null,
      log
    });
    await composition.start();
    emit({ type: "stateChanged", changedCollections: [] });
    await composition.start();
    settings = {
      ...DEFAULT_GAME_BROWSER_SETTINGS,
      effects: { enabled: true, level: "light", dimBrightSkills: true, hideHitEffects: false, density: 100 }
    };
    await composition.start();
    expect(log.mock.calls.map(([effects]) => effects.brightness)).toEqual([1, 0.7]);
    composition.dispose();
  });
});

describe("role page effect trace file", () => {
  it("appends bounded trace lines only when a development trace file is configured", async () => {
    const { mkdtemp, readFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const directory = await mkdtemp(join(tmpdir(), "rion-effects-trace-"));
    const file = join(directory, "diagnostics", "effects-trace.jsonl");
    const listeners = new Map<string, (event: { returnValue: unknown }, message?: unknown) => void>();
    const composition = createElectronRolePagePresentation({
      core: {
        invoke: ({ type }: { type: string }) =>
          Promise.resolve(type === "rolePageProjectionsList" ? [] : DEFAULT_GAME_BROWSER_SETTINGS),
        subscribeCoreEvents: () => () => undefined
      } as never,
      ipcMain: { on: (channel, listener) => listeners.set(channel, listener), removeListener: vi.fn() },
      snapshot: () => null,
      traceFile: file
    });
    await composition.start();
    const start = { returnValue: undefined as unknown };
    listeners.get("rion-studio:role-game-effects-sync")!(start);
    expect(start.returnValue).toMatchObject({ trace: true, effects: { enabled: false } });
    const trace = listeners.get("rion-studio:role-game-effects-trace")!;
    trace({ returnValue: undefined }, "{\"a\":1}");
    trace({ returnValue: undefined }, 7);
    trace({ returnValue: undefined }, "{\"b\":2}");
    await vi.waitFor(async () => expect(await readFile(file, "utf8")).toBe("{\"a\":1}\n{\"b\":2}\n"));
    composition.dispose();
  });
});

describe("Chromium role page preload", () => {
  function ports(effects: unknown, trace = false, frameRate = 0) {
    const listeners: Array<(event: unknown, message: unknown) => void> = [];
    const setter = vi.fn();
    const executeInMainWorld = vi.fn((_script: { args?: unknown[] }) => setter);
    const executeJavaScriptInIsolatedWorld = vi.fn(() => Promise.resolve(undefined));
    const send = vi.fn();
    installChromiumRolePagePresentation({
      contextBridge: { executeInMainWorld },
      ipc: {
        sendSync: () => (effects === null ? null : { effects, frameRate, trace }),
        send,
        on: (_channel, listener) => listeners.push(listener)
      },
      webFrame: { executeJavaScriptInIsolatedWorld },
      isMainFrame: true
    });
    return { listeners, setter, send, executeInMainWorld, executeJavaScriptInIsolatedWorld };
  }

  it("hands the main world a bounded trace reporter only when main asks for a trace", () => {
    const settings = { enabled: true, brightness: 0.7, dimBrightSkills: true, hideHitEffects: false, density: 1 };
    const plain = ports(settings);
    expect(Object.keys(plain.executeInMainWorld.mock.calls[0]![0].args![0] as object)).not.toContain("report");
    const traced = ports(settings, true);
    const { report } = traced.executeInMainWorld.mock.calls[0]![0].args![0] as { report: (line: unknown) => void };
    report("{\"groups\":[]}");
    report("x".repeat(70_000));
    report(42);
    expect(traced.send.mock.calls).toEqual([["rion-studio:role-game-effects-trace", "{\"groups\":[]}"]]);
  });

  it("never hooks WebGL on a page loaded while dimming is off", () => {
    const { executeInMainWorld } =
      ports({ enabled: false, brightness: 1, dimBrightSkills: false, hideHitEffects: false, density: 1 });
    expect(executeInMainWorld).not.toHaveBeenCalled();
  });

  it("installs at document start when enabled and applies later changes live", () => {
    const { listeners, setter, executeInMainWorld } =
      ports({ enabled: true, brightness: 0.25, dimBrightSkills: true, hideHitEffects: false, density: 0.75 });
    expect(executeInMainWorld).toHaveBeenCalledTimes(1);
    listeners[0]!(undefined, {
      type: "effects",
      settings: { enabled: false, brightness: 1, dimBrightSkills: false, hideHitEffects: false, density: 1 }
    });
    expect(setter).toHaveBeenCalledWith(1, false, false, 1);
  });

  it("gates frames before the effect hooks and leaves an unlimited page alone until a limit applies", () => {
    const off = { enabled: false, brightness: 1, dimBrightSkills: false, hideHitEffects: false, density: 1 };
    const limited = ports({ ...off, enabled: true }, false, 15);
    expect(limited.executeInMainWorld.mock.calls.map(([script]) => script.args)).toEqual([
      [15], [{ brightness: 1, dimBrightSkills: false, hideHitEffects: false, density: 1 }]
    ]);
    const plain = ports(off);
    plain.listeners[0]!(undefined, { type: "frameRate", limit: 0 });
    expect(plain.executeInMainWorld).not.toHaveBeenCalled();
    plain.listeners[0]!(undefined, { type: "frameRate", limit: 30 });
    plain.listeners[0]!(undefined, { type: "frameRate", limit: 0 });
    expect(plain.executeInMainWorld).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ args: [30] }));
    expect(plain.setter.mock.calls).toEqual([[0]]);
  });

  it("runs indicators in the isolated overlay world and ignores malformed messages", () => {
    const { listeners, executeJavaScriptInIsolatedWorld } = ports(null);
    listeners[0]!(undefined, { type: "zoomIndicator", label: "<img>" });
    listeners[0]!(undefined, { type: "zoomIndicator", label: "125%" });
    expect(executeJavaScriptInIsolatedWorld).toHaveBeenCalledTimes(1);
    const [worldId, scripts] = executeJavaScriptInIsolatedWorld.mock.calls[0] as unknown as
      [number, Array<{ code: string }>];
    expect(worldId).toBe(1004);
    expect(scripts[0]!.code).toContain("__rionStudioZoomIndicator?.(\"125%\")");
    expect(scripts[0]!.code).not.toContain("__RION_STUDIO_RUNTIME_INDICATOR_CSS__");
    expect(() => new Function(assembleZoomIndicatorScript("125%"))).not.toThrow();
  });

  it("shows a bounded single-line notice as inert text", () => {
    const { listeners, executeJavaScriptInIsolatedWorld } = ports(null);
    for (const label of ["", "a".repeat(81), "two\nlines", 5]) {
      listeners[0]!(undefined, { type: "notice", label });
    }
    listeners[0]!(undefined, { type: "notice", label: "Saved", extra: true });
    expect(executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
    listeners[0]!(undefined, { type: "notice", label: "已儲存 \"A\"" });
    const [, scripts] = executeJavaScriptInIsolatedWorld.mock.calls[0] as unknown as
      [number, Array<{ code: string }>];
    expect(scripts[0]!.code).toContain('__rionStudioZoomIndicator?.("已儲存 \\"A\\"")');
    expect(() => new Function(scripts[0]!.code)).not.toThrow();
  });
});

describe("window memory geometry", () => {
  const topology = {
    displays: [{
      id: 1, isPrimary: true, scaleFactor: 2,
      bounds: { x: 0, y: 0, width: 1512, height: 982 },
      workArea: { x: 0, y: 33, width: 1512, height: 949 },
      label: "Built-in", isInternal: true, resolution: { width: 1512, height: 982 }
    }]
  } as unknown as DisplayTopologySnapshotRecord;
  const entry = (bounds: { x: number; y: number; width: number; height: number }, id = 1):
    SourceWindowMemoryRecord => ({
    key: "role:a",
    targetDisplay: { id },
    placement: { normalBounds: bounds, savedWorkArea: bounds, presentation: "normal" },
    windowZoomFactor: 1,
    updatedAt: "2026-11-08T00:00:00Z"
  });

  it("reopens a source on its display, fitted to the current work area", () => {
    expect(rememberedLaunchGeometry(entry({ x: 900, y: 500, width: 1000, height: 800 }), topology, []))
      .toEqual({
        displayId: 1, scaleFactor: 2, workArea: { x: 0, y: 33, width: 1512, height: 949 },
        bounds: { x: 512, y: 182, width: 1000, height: 800 }, presentation: "normal"
      });
  });

  it("cascades instead of stacking on a live window and ignores missing displays", () => {
    const bounds = { x: 100, y: 100, width: 800, height: 600 };
    expect(rememberedLaunchGeometry(entry(bounds), topology, [bounds])?.bounds)
      .toEqual({ x: 124, y: 124, width: 800, height: 600 });
    expect(rememberedLaunchGeometry(entry(bounds, 7), topology, [])).toBeNull();
  });

  it("restores the main window only where it stays reachable", () => {
    const areas = [{ x: 0, y: 33, width: 1512, height: 949 }];
    const minimum = { width: 960, height: 640 };
    expect(fitMainWindowMemory({ bounds: { x: 40, y: 50, width: 1200, height: 800 }, maximized: false }, areas, minimum))
      .toEqual({ x: 40, y: 50, width: 1200, height: 800 });
    expect(fitMainWindowMemory({ bounds: { x: 4000, y: 50, width: 1200, height: 800 }, maximized: false }, areas, minimum))
      .toBeNull();
  });

  it("restores a spanning main window onto the display that showed most of it", () => {
    const areas = [
      { x: 0, y: 0, width: 1920, height: 1040 },
      { x: 1920, y: 0, width: 1920, height: 1040 }
    ];
    const memory = { bounds: { x: 1780, y: 80, width: 1440, height: 900 }, maximized: false };
    expect(fitMainWindowMemory(memory, areas, { width: 960, height: 640 }))
      .toEqual({ x: 1920, y: 80, width: 1440, height: 900 });
    expect(fitMainWindowMemory(memory, [...areas].reverse(), { width: 960, height: 640 }))
      .toEqual({ x: 1920, y: 80, width: 1440, height: 900 });
  });

  it("records only completed native frame changes outside full screen", () => {
    const listeners = new Map<string, () => void>();
    let fullScreen = false;
    const invoke = vi.fn(() => Promise.resolve({ sources: [] }));
    trackMainWindowMemory({
      getNormalBounds: () => ({ x: 10, y: 40, width: 1100, height: 700 }),
      isDestroyed: () => false,
      isFullScreen: () => fullScreen,
      isMaximized: () => false,
      isMinimized: () => false,
      maximize: vi.fn(),
      on: (event, listener) => listeners.set(event, listener),
      once: vi.fn()
    }, { invoke } as never, undefined);
    listeners.get("resized")!();
    listeners.get("moved")!();
    fullScreen = true;
    listeners.get("resized")!();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith({
      type: "mainWindowMemoryReplace",
      record: { bounds: { x: 10, y: 40, width: 1100, height: 700 }, maximized: false }
    });
  });
});
