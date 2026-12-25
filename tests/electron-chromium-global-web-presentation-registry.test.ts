import { describe, expect, it, vi } from "vitest";
import { updateWorkspaceWebTheme } from "../src/electron/main/workspaceWebTheme";
import { updateWorkspaceStartAppearance } from "../src/electron/main/workspaceStartPage";
import { workspaceWebChromeCopy } from "../src/electron/main/workspaceWebStatus";

import type { GlobalWebProfilePathsRecord } from "../src/shared/generated";
import {
  ChromiumGlobalWebPresentationRegistry
} from "../src/electron/main/chromiumGlobalWebPresentationRegistry";
import {
  WORKSPACE_WEB_CHROME_ACTION_CHANNEL,
  WORKSPACE_WEB_CHROME_SHELL_SESSION,
  WORKSPACE_WEB_CHROME_STATE_CHANNEL
} from "../src/shared/workspaceWebChrome";
import { ChromiumGlobalWebSessionRegistry } from
  "../src/electron/main/chromiumGlobalWebSessionRegistry";
import { ChromiumGlobalWebSurfaceRegistry } from
  "../src/electron/main/chromiumGlobalWebSurfaceRegistry";
import type {
  ChromiumRoleSurfaceBounds,
  ChromiumRoleSurfaceEventMap,
  ChromiumRoleSurfaceParentPort,
  ChromiumRoleSurfaceWebContentsPort,
  ChromiumRoleWebContentsViewPort
} from "../src/electron/main/chromiumRoleSurfacePorts";
import type { ChromiumRoleSessionPort } from
  "../src/electron/main/chromiumRoleSessionRegistry";
import type {
  ChromiumWindowOpenDetails,
  ChromiumWindowOpenHandlerResponse
} from "../src/electron/main/chromiumPopupPorts";

type Listener = (...arguments_: unknown[]) => unknown;

class FakeContents implements ChromiumRoleSurfaceWebContentsPort {
  setIgnoreMenuShortcuts = vi.fn();
  readonly listeners = new Map<keyof ChromiumRoleSurfaceEventMap, Set<Listener>>();
  readonly loadedUrls: string[] = [];
  readonly sent: Array<Readonly<{ channel: string; value: unknown }>> = [];
  readonly close = vi.fn();
  readonly session: ChromiumRoleSessionPort;
  currentUrl = "";
  destroyed = false;
  audioMuted = false;
  zoomFactor = 1;
  historyIndex = 0;
  history = ["https://fixture.test/start"];
  windowOpenHandler:
    ((details: ChromiumWindowOpenDetails) => ChromiumWindowOpenHandlerResponse) | null = null;
  readonly navigationHistory = {
    canGoBack: () => this.historyIndex > 0,
    canGoForward: () => this.historyIndex < this.history.length - 1,
    goBack: () => {
      this.historyIndex -= 1;
      this.currentUrl = this.history[this.historyIndex]!;
    },
    goForward: () => {
      this.historyIndex += 1;
      this.currentUrl = this.history[this.historyIndex]!;
    }
  };
  readonly reload = vi.fn();

  constructor(session: ChromiumRoleSessionPort) {
    this.session = session;
  }

  executeJavaScriptInIsolatedWorld(): Promise<unknown> {
    return Promise.resolve(undefined);
  }

  getURL(): string { return this.currentUrl; }
  getZoomFactor(): number { return this.zoomFactor; }
  isAudioMuted(): boolean { return this.audioMuted; }
  isCurrentlyAudible(): boolean { return false; }
  isDestroyed(): boolean { return this.destroyed; }

  loadURL(url: string): Promise<void> {
    this.loadedUrls.push(url);
    return Promise.resolve();
  }

  on<EventName extends keyof ChromiumRoleSurfaceEventMap>(
    event: EventName,
    listener: ChromiumRoleSurfaceEventMap[EventName]
  ): void {
    const listeners = this.listeners.get(event) ?? new Set<Listener>();
    listeners.add(listener as unknown as Listener);
    this.listeners.set(event, listeners);
  }

  removeListener<EventName extends keyof ChromiumRoleSurfaceEventMap>(
    event: EventName,
    listener: ChromiumRoleSurfaceEventMap[EventName]
  ): void {
    this.listeners.get(event)?.delete(listener as unknown as Listener);
  }

  send(channel: string, value: unknown): void {
    this.sent.push({ channel, value });
  }

  setWindowOpenHandler(
    handler: (details: ChromiumWindowOpenDetails) => ChromiumWindowOpenHandlerResponse
  ): void {
    this.windowOpenHandler = handler;
  }

  setAudioMuted(muted: boolean): void { this.audioMuted = muted; }
  setZoomFactor(factor: number): void { this.zoomFactor = factor; }

  emit<EventName extends keyof ChromiumRoleSurfaceEventMap>(
    event: EventName,
    ...arguments_: Parameters<ChromiumRoleSurfaceEventMap[EventName]>
  ): void {
    for (const listener of this.listeners.get(event) ?? []) listener(...arguments_);
  }

  finish(url: string): void {
    this.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url });
    this.currentUrl = url;
    if (url.startsWith("http")) {
      if (this.history[this.historyIndex] !== url) {
        this.history = [...this.history.slice(0, this.historyIndex + 1), url];
        this.historyIndex = this.history.length - 1;
      }
    }
    this.emit("did-navigate", {}, url, 200, "OK");
    this.emit("did-finish-load");
  }

  destroy(): void {
    this.destroyed = true;
    this.emit("destroyed");
  }
}

class FakeView implements ChromiumRoleWebContentsViewPort {
  readonly setBackgroundColor = vi.fn();
  readonly webContents: FakeContents;
  bounds: ChromiumRoleSurfaceBounds = { x: 0, y: 0, width: 0, height: 0 };
  visible = false;
  ignoreNextVisibility = false;

  constructor(session: ChromiumRoleSessionPort) {
    this.webContents = new FakeContents(session);
  }

  getBounds(): ChromiumRoleSurfaceBounds { return { ...this.bounds }; }
  getVisible(): boolean { return this.visible; }
  setBounds(bounds: ChromiumRoleSurfaceBounds): void { this.bounds = { ...bounds }; }
  setVisible(visible: boolean): void {
    if (this.ignoreNextVisibility) {
      this.ignoreNextVisibility = false;
      return;
    }
    this.visible = visible;
  }
}

class FakeParent implements ChromiumRoleSurfaceParentPort {
  constructor(readonly id = 1) {}
  readonly children: ChromiumRoleWebContentsViewPort[] = [];
  readonly contentView = {
    addChildView: (view: ChromiumRoleWebContentsViewPort) => {
      this.children.push(view);
    },
    removeChildView: (view: ChromiumRoleWebContentsViewPort) => {
      const index = this.children.indexOf(view);
      if (index >= 0) this.children.splice(index, 1);
    }
  };
  isDestroyed(): boolean { return false; }
}

function fakeSession(storagePath: string | null): ChromiumRoleSessionPort {
  return {
    storagePath,
    protocol: { handle: vi.fn() },
    on: vi.fn(),
    cookies: { flushStore: vi.fn(async () => undefined) },
    flushStorageData: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    setDevicePermissionHandler: vi.fn(),
    setDisplayMediaRequestHandler: vi.fn(),
    setBluetoothPairingHandler: vi.fn(),
    webRequest: { onErrorOccurred: vi.fn() }
  } as unknown as ChromiumRoleSessionPort;
}

function profile(platform: "darwin" | "win32" = "darwin"): GlobalWebProfilePathsRecord {
  return {
    profileKey: "global-web",
    chromiumUserDataDir: platform === "win32"
      ? "C:\\RionData\\web-profiles\\global-web\\chromium"
      : "/RionData/web-profiles/global-web/chromium"
  };
}

function harness(shellStoragePath: string | null = null, platform: "darwin" | "win32" = "darwin") {
  const contentSession = fakeSession(profile(platform).chromiumUserDataDir);
  const shellSession = fakeSession(shellStoragePath);
  const sessions = new ChromiumGlobalWebSessionRegistry(
    { fromPath: vi.fn(() => contentSession) },
    platform
  );
  const views: FakeView[] = [];
  const preferences: Array<Record<string, unknown>> = [];
  const factory = {
    create: (options: { webPreferences: Record<string, unknown> }) => {
      preferences.push(options.webPreferences);
      const view = new FakeView(
        options.webPreferences.session as ChromiumRoleSessionPort
      );
      views.push(view);
      return view;
    }
  };
  const content = new ChromiumGlobalWebSurfaceRegistry(
    sessions,
    factory as never
  );
  let ipcListener: ((event: { sender: object }, value: unknown) => void) | null = null;
  const ipcMain = {
    on: vi.fn((_channel, listener) => { ipcListener = listener; }),
    removeListener: vi.fn()
  };
  const errors = vi.fn();
  const toggleCell = vi.fn(async (_surfaceId: string): Promise<unknown> => null);
  const subject = new ChromiumGlobalWebPresentationRegistry({
    content,
    views: factory as never,
    shell: {
      documentPath: "/Rion/out/renderer/runtime-web-chrome-electron.html",
      ipcMain,
      preloadPath: "/Rion/out/preload/workspaceWebChrome.cjs",
      session: shellSession,
      sessionIdentity: WORKSPACE_WEB_CHROME_SHELL_SESSION
    },
    onError: errors,
    toggleCell,
    platform
  });
  const parent = new FakeParent();
  return {
    subject,
    parent,
    views,
    preferences,
    contentSession,
    shellSession,
    errors,
    toggleCell,
    ipcMain,
    emitAction: (sender: object, value: unknown) => ipcListener?.({ sender }, value),
    input: {
      attemptGeneration: "attempt-web-1",
      surfaceId: "web-tab-1-1",
      slotId: "slot-web-1",
      generation: 1,
      profile: profile(platform),
      parent,
      url: "https://fixture.test/start",
      bounds: { x: 10, y: 20, width: 700, height: 500 },
      visible: true,
      zoomFactor: 1,
      audioMuted: false,
      tabId: "tab-web-1",
      windowGeneration: 2,
      windowId: "window-web-1"
    }
  };
}

async function finishCreate(subject: ReturnType<typeof harness>) {
  const creation = subject.subject.create(subject.input);
  await vi.waitFor(() => expect(subject.views).toHaveLength(2));
  const shell = subject.views[0]!.webContents;
  const content = subject.views[1]!.webContents;
  shell.finish(shell.loadedUrls[0]!);
  content.finish("https://fixture.test/start");
  await creation;
  return { shell, content };
}

describe("Chromium paired Workspace Web presentation", () => {
  it.each(["darwin", "win32"] as const)("projects attached loading content and preserves the latest geometry on %s", async (platform) => {
    const fixture = harness(null, platform);
    const attached = vi.fn();
    const creation = fixture.subject.create({ ...fixture.input, onAttached: attached });
    await vi.waitFor(() => expect(attached).toHaveBeenCalledOnce());
    const bounds = { x: 20, y: 60, width: 420, height: 380 };
    for (const resize of [
      { x: 0, y: 8, width: 900, height: 700 },
      { x: 90, y: 80, width: 240, height: 180 }, bounds
    ]) fixture.subject.setBounds(fixture.input.surfaceId, 1, resize);
    fixture.subject.setVisible(fixture.input.surfaceId, 1, false);
    fixture.subject.setZoomFactor(fixture.input.surfaceId, 1, 0.8);
    expect(fixture.subject.readProjection(fixture.input.surfaceId, 1)).toMatchObject({ bounds, visible: false });
    const shell = fixture.views[0]!.webContents;
    const content = fixture.views[1]!.webContents;
    shell.finish(shell.loadedUrls[0]!);
    // A toolbar completion between native resize events cannot restore its
    // launch rectangle or reveal the now-inactive paired content.
    fixture.subject.setBounds(fixture.input.surfaceId, 1, { ...bounds, width: 700 });
    fixture.subject.setBounds(fixture.input.surfaceId, 1, bounds);
    content.finish("https://fixture.test/start");
    await creation;
    expect(fixture.subject.readProjection(fixture.input.surfaceId, 1)).toMatchObject({ bounds, visible: false, zoomFactor: 0.8 });
    expect(attached).toHaveBeenCalledOnce();
    shell.close.mockImplementation(() => shell.destroy());
    content.close.mockImplementation(() => content.destroy());
    await fixture.subject.dispose();
  });

  it.each(["darwin", "win32"] as const)("rehydrates and broadcasts themes to live and hidden chrome on %s", async platform => {
    updateWorkspaceWebTheme("dark");
    const first = harness(null, platform);
    const second = harness(null, platform);
    const a = await finishCreate(first);
    const b = await finishCreate(second);
    const theme = (shell: FakeContents) => (shell.sent.at(-1)?.value as { resolvedTheme: string }).resolvedTheme;
    expect(theme(a.shell)).toBe("dark");
    expect(theme(b.shell)).toBe("dark");
    second.subject.setVisible(second.input.surfaceId, 1, false);
    const loads = [a.content.loadedUrls.length, b.content.loadedUrls.length];
    updateWorkspaceWebTheme("light");
    expect(theme(a.shell)).toBe("light");
    expect(theme(b.shell)).toBe("light");
    expect([a.content.loadedUrls.length, b.content.loadedUrls.length]).toEqual(loads);
    expect(a.content.reload).not.toHaveBeenCalled();
    expect(b.content.reload).not.toHaveBeenCalled();
    const sent = a.shell.sent.length;
    updateWorkspaceWebTheme("light");
    expect(a.shell.sent).toHaveLength(sent);
    a.shell.sent.length = 0;
    a.shell.finish(a.shell.loadedUrls[0]!);
    expect(theme(a.shell)).toBe("light");
    for (const pair of [a, b]) {
      pair.shell.close.mockImplementation(() => pair.shell.destroy());
      pair.content.close.mockImplementation(() => pair.content.destroy());
    }
    await first.subject.dispose();
    const closedSent = a.shell.sent.length;
    updateWorkspaceWebTheme("dark");
    expect(a.shell.sent).toHaveLength(closedSent);
    expect(theme(b.shell)).toBe("dark");
    await second.subject.dispose();
    updateWorkspaceWebTheme("light");
    expect(first.errors).not.toHaveBeenCalled();
    expect(second.errors).not.toHaveBeenCalled();
  });

  it.each(["darwin", "win32"] as const)("uses the latest theme when a pending shell finishes loading on %s", async platform => {
    updateWorkspaceWebTheme("light");
    const subject = harness(null, platform);
    const creation = subject.subject.create(subject.input);
    await vi.waitFor(() => expect(subject.views).toHaveLength(2));
    updateWorkspaceWebTheme("dark");
    const shell = subject.views[0]!.webContents;
    const content = subject.views[1]!.webContents;
    expect(shell.sent).toHaveLength(0);
    shell.finish(shell.loadedUrls[0]!);
    content.finish("https://fixture.test/start");
    await creation;
    expect(shell.sent.at(-1)?.value).toMatchObject({ resolvedTheme: "dark" });
    shell.close.mockImplementation(() => shell.destroy());
    content.close.mockImplementation(() => content.destroy());
    await subject.subject.dispose();
    updateWorkspaceWebTheme("light");
  });
  it.each(["darwin", "win32"] as const)("hydrates, updates and releases localized chrome subscriptions on %s", async platform => {
    const subject = harness(null, platform);
    const creation = subject.subject.create(subject.input);
    await vi.waitFor(() => expect(subject.views).toHaveLength(2));
    updateWorkspaceStartAppearance({ language: "zh-TW" });
    const shell = subject.views[0]!.webContents;
    const content = subject.views[1]!.webContents;
    shell.finish(shell.loadedUrls[0]!);
    content.finish("https://fixture.test/start");
    await creation;
    expect(shell.sent.at(-1)?.value).toMatchObject({ language: "zh-TW", labels: workspaceWebChromeCopy("zh-TW") });
    subject.subject.setVisible(subject.input.surfaceId, 1, false);
    const loadedUrls = [...content.loadedUrls];
    for (const language of ["zh-CN", "ja", "en"] as const) {
      updateWorkspaceStartAppearance({ language });
      expect(shell.sent.at(-1)?.value).toMatchObject({ language, labels: workspaceWebChromeCopy(language) });
    }
    expect(content.loadedUrls).toEqual(loadedUrls);
    expect(content.reload).not.toHaveBeenCalled();
    const count = shell.sent.length;
    updateWorkspaceStartAppearance({ language: "en" });
    expect(shell.sent).toHaveLength(count);
    shell.sent.length = 0;
    shell.finish(shell.loadedUrls[0]!);
    expect(shell.sent.at(-1)?.value).toMatchObject({ language: "en", labels: workspaceWebChromeCopy("en") });
    shell.close.mockImplementation(() => shell.destroy());
    content.close.mockImplementation(() => content.destroy());
    await subject.subject.dispose();
    const closedCount = shell.sent.length;
    updateWorkspaceStartAppearance({ language: "ja" });
    expect(shell.sent).toHaveLength(closedCount);
    updateWorkspaceStartAppearance({ language: "en" });
    expect(subject.errors).not.toHaveBeenCalled();
  });
  it.each(["darwin", "win32"] as const)("retains exact retirement and classifies a missing local chrome document on %s", async platform => {
    const fixture = harness(null, platform);
    const creation = fixture.subject.create(fixture.input);
    const outcome = creation.catch(error => error);
    await vi.waitFor(() => expect(fixture.views).toHaveLength(2));
    const shell = fixture.views[0]!.webContents;
    const content = fixture.views[1]!.webContents;
    content.close.mockImplementation(() => content.destroy());
    shell.emit("did-fail-load", {}, -6, "ERR_FILE_NOT_FOUND", shell.loadedUrls[0]!, true, 1, 1);
    await vi.waitFor(() => expect(shell.close).toHaveBeenCalledOnce());
    expect(fixture.subject.wasRetired(fixture.input.surfaceId, 1)).toBe(false);
    shell.destroy();
    expect(await outcome).toMatchObject({ code: "ELECTRON_WORKSPACE_WEB_CHROME_FILE_NOT_FOUND" });
    expect(fixture.subject.wasRetired(fixture.input.surfaceId, 1)).toBe(true);
    expect(fixture.parent.children).toEqual([]);
    expect(await fixture.subject.closeSurface(fixture.input.surfaceId, 1)).toBe(false);
    await fixture.subject.dispose();
  });

  it("observes the local chrome load when content creation fails before it is awaited", async () => {
    const fixture = harness();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const creation = fixture.subject.create({ ...fixture.input, url: "not a web address" });
      const outcome = creation.then(() => null, error => error);
      const shell = fixture.views[0]!.webContents;
      shell.close.mockImplementation(() => shell.destroy());
      expect(await outcome).toMatchObject({ code: "ELECTRON_GLOBAL_WEB_SURFACE_URL_INVALID" });
      expect(shell.close).toHaveBeenCalledOnce();
      expect(fixture.subject.activeCount).toBe(0);
      // Let a rejected-but-unobserved load surface as unhandledRejection.
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(unhandled).not.toHaveBeenCalled();
      await fixture.subject.dispose();
    } finally {
      process.removeListener("unhandledRejection", unhandled);
    }
  });

  it.each(["darwin", "win32"] as const)("terminalizes a rejected shell navigation without a load event on %s", async platform => {
    const subject = harness(null, platform);
    const failure = new Error("ERR_ABORTED: local shell navigation cancelled");
    let rejectNavigation!: (error: Error) => void;
    const navigation = new Promise<void>((_resolve, reject) => { rejectNavigation = reject; });
    const load = vi.spyOn(FakeContents.prototype, "loadURL")
      .mockImplementationOnce(() => navigation);
    try {
      const creation = subject.subject.create(subject.input);
      const outcome = creation.then(() => null, error => error);
      await vi.waitFor(() => expect(subject.views).toHaveLength(2));
      const shell = subject.views[0]!.webContents;
      const content = subject.views[1]!.webContents;
      shell.close.mockImplementation(() => shell.destroy());
      content.close.mockImplementation(() => content.destroy());
      rejectNavigation(failure);
      await vi.waitFor(() => expect(shell.close).toHaveBeenCalledOnce());
      expect(await outcome).toBe(failure);
      expect(subject.subject.activeCount).toBe(0);
      expect(subject.subject.wasRetired(subject.input.surfaceId, 1)).toBe(true);
      expect(subject.subject.wasRetired(subject.input.surfaceId, 2)).toBe(false);
      expect(subject.subject.wasRetired("never-created", 1)).toBe(false);
      expect(subject.parent.children).toEqual([]);
      await subject.subject.dispose();
    } finally {
      load.mockRestore();
    }
  });

  it.each(["loading", "closing"] as const)("moves both views of a %s Web slot to one native host", async (phase) => {
    const fixture = harness();
    const target = new FakeParent(2);
    const attached = vi.fn();
    const creation = fixture.subject.create({ ...fixture.input, onAttached: attached });
    await vi.waitFor(() => expect(attached).toHaveBeenCalledOnce());
    const [shell, content] = fixture.views.map((view) => view.webContents) as [FakeContents, FakeContents];
    shell.close.mockImplementation(() => shell.destroy());
    content.close.mockImplementation(() => content.destroy());
    const finish = async () => {
      shell.finish(shell.loadedUrls[0]!);
      content.finish("https://fixture.test/start");
      await creation;
    };
    if (phase === "closing") await finish();
    const move = fixture.subject.reparentSurface(fixture.input.surfaceId, 1, target);
    if (phase === "loading") {
      await move;
      expect(fixture.parent.children).toEqual([]);
      expect(target.children).toHaveLength(2);
      await finish();
    } else {
      const close = fixture.subject.closeSurface(fixture.input.surfaceId, 1);
      await move;
      await expect(close).resolves.toBe(true);
      expect([...fixture.parent.children, ...target.children]).toEqual([]);
    }
    await fixture.subject.dispose();
  });

  it("isolates persistent remote content from local Rion-owned chrome", async () => {
    const subject = harness();
    const { shell } = await finishCreate(subject);
    const evidence = subject.subject.runtimeEvidence("web-tab-1-1", 1);

    expect(subject.preferences[0]).toMatchObject({
      preload: "/Rion/out/preload/workspaceWebChrome.cjs",
      session: subject.shellSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    });
    expect(subject.preferences[1]).toMatchObject({
      disableHtmlFullscreenWindowResize: true,
      session: subject.contentSession
    });
    expect(subject.preferences[1]).not.toHaveProperty("preload");
    expect(evidence).toMatchObject({
      contentProfilePath: "/RionData/web-profiles/global-web/chromium",
      contentSession: "global-web-persistent",
      contentSessionStoragePath: "/RionData/web-profiles/global-web/chromium",
      contentUrl: "https://fixture.test/start",
      chromeShellSession: "rion-web-chrome-shell:memory",
      chromeShellStoragePath: null,
      isolatedSessions: true,
      containedFullscreen: false,
      containedFullscreenRevision: 0,
      chromeBounds: { x: 10, y: 20, width: 700, height: 40 },
      chromeVisible: true,
      contentBounds: { x: 10, y: 60, width: 700, height: 460 },
      contentVisible: true
    });
    expect(shell.windowOpenHandler?.({ url: "https://popup.test" }))
      .toEqual({ action: "deny" });
    expect(subject.parent.children).toEqual(subject.views);
  });

  it.each(["darwin", "win32"] as const)("projects website-link navigation into chrome on %s", async platform => {
    const subject = harness(null, platform);
    const { shell, content } = await finishCreate(subject);
    content.finish("https://fixture.test/card-destination");
    expect(shell.sent.at(-1)).toEqual({
      channel: WORKSPACE_WEB_CHROME_STATE_CHANNEL,
      value: expect.objectContaining({ url: "https://fixture.test/card-destination", canGoBack: true })
    });
    content.finish("rion-start://home/");
    expect(shell.sent.at(-1)).toEqual({
      channel: WORKSPACE_WEB_CHROME_STATE_CHANNEL,
      value: expect.objectContaining({ url: "rion-start://home/" })
    });
  });

  it("asks Core to resize the cell without disturbing the page", async () => {
    const subject = harness();
    const { shell, content } = await finishCreate(subject);
    const loaded = content.loadedUrls.length;
    const action = { surfaceId: "web-tab-1-1", generation: 1, type: "cell" };
    subject.emitAction(shell, action);
    expect(subject.toggleCell).toHaveBeenCalledExactlyOnceWith("web-tab-1-1");
    subject.emitAction(shell, { ...action, generation: 2 });
    expect(subject.toggleCell).toHaveBeenCalledOnce();
    expect(content.loadedUrls).toHaveLength(loaded);
    subject.errors.mockClear();
    subject.toggleCell.mockRejectedValueOnce(Object.assign(new Error("gone"), { code: "WORKSPACE_CELL_STALE" }));
    subject.emitAction(shell, action);
    await vi.waitFor(() => expect(subject.errors).toHaveBeenCalledWith(
      expect.objectContaining({ code: "WORKSPACE_CELL_STALE" })
    ));
  });

  it.each(["darwin", "win32"] as const)("keeps back, forward and home usable after in-page history on %s", async platform => {
    const subject = harness(null, platform);
    const { shell, content } = await finishCreate(subject);
    content.history = ["https://fixture.test/start", "https://fixture.test/start#next"];
    content.historyIndex = 1;
    content.currentUrl = content.history[1]!;
    for (const type of ["back", "forward"] as const) {
      subject.emitAction(shell, { surfaceId: "web-tab-1-1", generation: 1, type });
      content.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true, url: content.currentUrl });
      content.emit("did-navigate-in-page", {}, content.currentUrl, true, 1, 1);
      await Promise.resolve();
      expect(shell.sent.at(-1)?.value).toMatchObject({ url: content.currentUrl, loading: false });
    }
    subject.emitAction(shell, { surfaceId: "web-tab-1-1", generation: 1, type: "home" });
    expect(content.loadedUrls.at(-1)).toBe("rion-start://home/");
    content.finish("rion-start://home/");
    await Promise.resolve();
    expect(subject.errors).not.toHaveBeenCalled();
  });

  it.each(["darwin", "win32"] as const)("supersedes slow loads and presents failures locally on %s", async platform => {
    const subject = harness(null, platform);
    const { shell, content } = await finishCreate(subject);
    const action = (type: "navigate" | "home", url?: string) => subject.emitAction(shell, {
      surfaceId: "web-tab-1-1", generation: 1, type, ...(url ? { url } : {})
    });
    action("navigate", "https://slow.test/");
    action("home");
    expect(content.loadedUrls.at(-1)).toBe("rion-start://home/");
    content.emit("did-fail-load", {}, -105, "late", "https://slow.test/", true, 1, 1);
    content.finish("rion-start://home/");
    action("navigate", "https://offline.test/");
    content.emit("did-start-navigation", { url: "https://offline.test/", isMainFrame: true, isSameDocument: false });
    content.emit("did-fail-load", {}, -105, "offline", "https://offline.test/", true, 1, 1);
    expect(shell.sent.at(-1)?.value).toMatchObject({ errorCode: -105, loading: false,
      statusText: "Page could not load. Reload or go home." });
    action("home");
    content.finish("rion-start://home/");
    await Promise.resolve();
    expect(shell.sent.at(-1)?.value).toMatchObject({ url: "rion-start://home/", statusText: "" });
    expect(subject.errors).not.toHaveBeenCalled();
  });

  it("rejects a forged local-shell identity backed by persistent native storage", () => {
    expect(() => harness("/RionData/forged-persistent-shell"))
      .toThrowError(expect.objectContaining({
        code: "ELECTRON_WORKSPACE_WEB_CHROME_SHELL_INVALID"
      }));
  });

  it("accepts visible chrome actions only from the exact local sender", async () => {
    const subject = harness();
    const { shell, content } = await finishCreate(subject);
    subject.emitAction({}, {
      surfaceId: "web-tab-1-1",
      generation: 1,
      type: "ready"
    });
    expect(subject.errors).toHaveBeenCalledWith(expect.objectContaining({
      code: "ELECTRON_WORKSPACE_WEB_CHROME_SENDER_STALE"
    }));

    subject.emitAction(shell, {
      surfaceId: "web-tab-1-1",
      generation: 1,
      type: "navigate",
      url: "https://fixture.test/next"
    });
    await vi.waitFor(() => expect(content.loadedUrls.at(-1))
      .toBe("https://fixture.test/next"));
    content.finish("https://fixture.test/next");
    await vi.waitFor(() => expect(shell.sent.at(-1)).toEqual({
      channel: WORKSPACE_WEB_CHROME_STATE_CHANNEL,
      value: expect.objectContaining({
        url: "https://fixture.test/next",
        canGoBack: true
      })
    }));
    subject.emitAction(shell, {
      surfaceId: "web-tab-1-1",
      generation: 1,
      type: "home"
    });
    await vi.waitFor(() => expect(content.loadedUrls.at(-1))
      .toBe("rion-start://home/"));
    expect(WORKSPACE_WEB_CHROME_ACTION_CHANNEL)
      .toBe("rion:workspace-web-chrome:action");
  });

  it("projects slot geometry as a paired chrome/content transaction and drains both", async () => {
    const subject = harness();
    const { shell, content } = await finishCreate(subject);
    subject.subject.setBounds("web-tab-1-1", 1, {
      x: 40, y: 60, width: 900, height: 640
    });
    subject.subject.setVisible("web-tab-1-1", 1, false);

    expect(subject.views[0]!.bounds).toEqual({ x: 40, y: 60, width: 900, height: 40 });
    expect(subject.views[1]!.bounds).toEqual({ x: 40, y: 100, width: 900, height: 600 });
    expect(subject.subject.readProjection("web-tab-1-1", 1)).toEqual({
      bounds: { x: 40, y: 60, width: 900, height: 640 },
      visible: false,
      zoomFactor: 1
    });

    const close = subject.subject.closeSurface("web-tab-1-1", 1);
    await vi.waitFor(() => expect(shell.close).toHaveBeenCalledOnce());
    shell.destroy();
    await vi.waitFor(() => expect(content.close).toHaveBeenCalledOnce());
    content.destroy();
    await expect(close).resolves.toBe(true);
    expect(subject.subject.activeCount).toBe(0);
    expect(subject.parent.children).toEqual([]);
    await subject.subject.dispose();
    expect(subject.ipcMain.removeListener).toHaveBeenCalledOnce();
  });

  it("contains Chromium HTML fullscreen to the Web slot and restores exact paired bounds", async () => {
    const subject = harness();
    const { content } = await finishCreate(subject);

    content.emit("enter-html-full-screen");
    expect(subject.subject.runtimeEvidence("web-tab-1-1", 1)).toMatchObject({
      containedFullscreen: true,
      containedFullscreenRevision: 1,
      chromeBounds: { x: 10, y: 20, width: 700, height: 40 },
      chromeVisible: false,
      contentBounds: { x: 10, y: 20, width: 700, height: 500 },
      contentVisible: true,
      slotBounds: { x: 10, y: 20, width: 700, height: 500 }
    });

    subject.subject.setBounds("web-tab-1-1", 1, {
      x: 30, y: 40, width: 800, height: 600
    });
    expect(subject.subject.runtimeEvidence("web-tab-1-1", 1)).toMatchObject({
      containedFullscreen: true,
      containedFullscreenRevision: 1,
      chromeBounds: { x: 30, y: 40, width: 800, height: 40 },
      chromeVisible: false,
      contentBounds: { x: 30, y: 40, width: 800, height: 600 },
      slotBounds: { x: 30, y: 40, width: 800, height: 600 }
    });

    content.emit("leave-html-full-screen");
    expect(subject.subject.runtimeEvidence("web-tab-1-1", 1)).toMatchObject({
      containedFullscreen: false,
      containedFullscreenRevision: 2,
      chromeBounds: { x: 30, y: 40, width: 800, height: 40 },
      chromeVisible: true,
      contentBounds: { x: 30, y: 80, width: 800, height: 560 },
      contentVisible: true,
      slotBounds: { x: 30, y: 40, width: 800, height: 600 }
    });
    expect(subject.errors).not.toHaveBeenCalled();
  });

  it("fails closed on two-sided native readback mismatch and compensates visibility", async () => {
    const subject = harness();
    await finishCreate(subject);
    subject.views[1]!.ignoreNextVisibility = true;

    expect(() => subject.subject.setVisible("web-tab-1-1", 1, false))
      .toThrowError(expect.objectContaining({
        code: "ELECTRON_WORKSPACE_WEB_PRESENTATION_READBACK_FAILED"
      }));
    expect(subject.subject.readProjection("web-tab-1-1", 1)).toEqual({
      bounds: { x: 10, y: 20, width: 700, height: 500 },
      visible: true,
      zoomFactor: 1
    });

    subject.views[0]!.bounds = {
      ...subject.views[0]!.bounds,
      width: subject.views[0]!.bounds.width - 1
    };
    expect(() => subject.subject.readProjection("web-tab-1-1", 1))
      .toThrowError(expect.objectContaining({
        code: "ELECTRON_WORKSPACE_WEB_PRESENTATION_READBACK_FAILED"
      }));
  });
});
