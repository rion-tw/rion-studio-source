import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { acceptWorkspaceWebDownload } from "../src/electron/main/workspaceWebDownloads";
import type { CoreCommand, CoreEvent, DesktopPreferencesRecord } from "../src/shared/generated";

const native = vi.hoisted(() => ({
  menus: [] as { template: { click?: () => void; enabled?: boolean; label?: string; type?: string }[]; popup: unknown }[],
  notifications: [] as { options: { title: string; body: string }; click: () => void }[],
  register: vi.fn((_accelerator: string, _callback: () => void) => true),
  unregister: vi.fn(),
  setLoginItemSettings: vi.fn(),
  showItemInFolder: vi.fn()
}));

vi.mock("electron", () => ({
  app: {
    getAppMetrics: () => [
      { pid: 7, type: "Tab", cpu: { percentCPUUsage: 3 }, memory: { workingSetSize: 10 } }
    ],
    getLocale: () => "zh-TW",
    getLoginItemSettings: () => ({ openAtLogin: false }),
    getPath: () => "/pictures",
    isPackaged: true,
    setLoginItemSettings: native.setLoginItemSettings
  },
  BrowserWindow: { getAllWindows: () => [] },
  globalShortcut: { register: native.register, unregister: native.unregister },
  Menu: {
    buildFromTemplate: (template: never) => ({ popup: (popup: unknown) => native.menus.push({ template, popup }) })
  },
  Notification: class {
    static isSupported() { return true; }
    readonly #listeners = new Map<string, () => void>();
    constructor(readonly options: { title: string; body: string }) {}
    on(event: string, listener: () => void) { this.#listeners.set(event, listener); }
    show() {
      native.notifications.push({ options: this.options, click: () => this.#listeners.get("click")?.() });
    }
  },
  shell: { openPath: vi.fn(async () => ""), showItemInFolder: native.showItemInFolder }
}));

const { ElectronDesktopCompanion } = await import("../src/electron/main/electronDesktopCompanion");

function setup(initial: Partial<DesktopPreferencesRecord> = {}) {
  let preferences: DesktopPreferencesRecord = {
    systemNotifications: true, autoUpdateExtensions: true, ...initial
  };
  let emit: (event: CoreEvent) => void = () => undefined;
  const invoke = vi.fn(async (command: CoreCommand): Promise<unknown> => {
    if (command.type === "desktopPreferencesGet") return preferences;
    if (command.type === "desktopPreferencesReplace") return preferences = command.preferences;
    if (command.type === "appSnapshot") return { state: { roles: [{ id: "a", name: "法師" }] } };
    return { type: command.type };
  });
  const page = {
    capturePage: vi.fn(async () => ({ isEmpty: (): boolean => false, toPNG: () => Buffer.from("png") })),
    mainFrame: { framesInSubtree: [{ osProcessId: 7 }] }
  };
  const role = (roleId: string) => ({ roleId, generation: 2, tabId: "tab", windowId: "window" });
  const roles = [role("a")];
  const input = {
    core: { invoke, subscribeCoreEvents: (listener: typeof emit) => { emit = listener; return vi.fn(); } },
    extensions: { menu: vi.fn((): unknown => null), openPage: vi.fn(async () => undefined) },
    focusedRole: vi.fn(() => null as ReturnType<typeof role> | null),
    onError: vi.fn(),
    pageContents: () => page,
    platform: "darwin",
    presentMainWindow: vi.fn(async () => undefined),
    roles: () => roles,
    runtimeTarget: vi.fn(() => ({ activeTabId: "tab" }) as never),
    showGameWindow: vi.fn(async () => undefined),
    showNotice: vi.fn()
  };
  const companion = new ElectronDesktopCompanion(input as never);
  companions.push(companion);
  const fallback = { invoke: vi.fn(async () => "fallback") };
  const dispatcher = companion.dispatcher(fallback as never);
  const call = (method: string, ...args: unknown[]) =>
    dispatcher.invoke({} as never, method as never, args as never) as Promise<unknown>;
  return { call, companion, emit: (event: CoreEvent) => emit(event), input, invoke, page, role, roles };
}

function run(outcome: "completed" | "failed", trial = false): CoreEvent {
  return { type: "macroRunFinished", run: {
    id: "run", macroId: "m", macroName: "補血", roleIds: ["a"], startedAt: "", endedAt: "",
    iterations: 1, outcome, trial
  } };
}

function download(hasUserGesture = true) {
  let listener: (event: unknown, state: "completed" | "cancelled" | "interrupted") => void;
  const item = {
    getFilename: () => "a.zip",
    getSavePath: () => "/chosen/a.zip",
    hasUserGesture: () => hasUserGesture,
    once: (_event: "done", next: typeof listener) => { listener = next; },
    setSaveDialogOptions: vi.fn()
  };
  return { done: (state: Parameters<typeof listener>[1]) => listener({}, state), item };
}

const companions: { dispose: () => void }[] = [];
afterEach(() => { for (const companion of companions.splice(0)) companion.dispose(); });

beforeEach(() => {
  native.menus.length = 0;
  native.notifications.length = 0;
  vi.clearAllMocks();
  native.register.mockImplementation(() => true);
});

describe("desktop companion notifications", () => {
  const titles = () => native.notifications.map(({ options }) => options.title);

  it("reports a failed macro but not a finished run or a trial", async () => {
    const { companion, emit, input } = setup();
    await companion.start();
    emit(run("completed"));
    emit(run("failed", true));
    emit(run("failed"));
    expect(titles()).toEqual(["巨集「補血」已停止"]);
    native.notifications[0]!.click();
    expect(input.presentMainWindow).toHaveBeenCalledOnce();
  });

  it("reports each crash once and a new crash after recovery", async () => {
    const { companion, emit } = setup();
    await companion.start();
    const crashed = { type: "browserStatuses", statuses: [
      { roleId: "a", state: "running", issueReason: "runtime-crashed" }
    ] } as CoreEvent;
    emit(crashed);
    emit(crashed);
    await vi.waitFor(() => expect(titles()).toEqual(["「法師」的遊戲頁面已停止"]));
    emit({ type: "browserStatuses", statuses: [{ roleId: "a", state: "running" }] } as CoreEvent);
    emit(crashed);
    await vi.waitFor(() => expect(titles()).toHaveLength(2));
  });

  it("opens the game behind a finished timer", async () => {
    const { companion, emit, input } = setup();
    await companion.start();
    emit({ type: "roleTimerElapsed", timer: {
      id: "t", roleId: "a", durationSeconds: 300, endsAt: "", elapsed: true
    } });
    await vi.waitFor(() => expect(native.notifications[0]?.options.body).toBe("「法師」的 5 分鐘計時已結束。"));
    native.notifications[0]!.click();
    expect(input.showGameWindow).toHaveBeenCalledExactlyOnceWith("window");
  });

  it("keeps the break reminder independent of the general switch", async () => {
    const { companion, emit } = setup({ systemNotifications: false, breakReminderMinutes: 60 });
    await companion.start();
    emit(run("failed"));
    emit({ type: "playBreakReminder", minutes: 60 });
    expect(titles()).toEqual(["休息一下吧"]);
  });

  it("reveals a finished download", async () => {
    const { companion } = setup();
    expect(acceptWorkspaceWebDownload(download().item)).toBe(false);
    await companion.start();
    const finished = download();
    expect(acceptWorkspaceWebDownload(finished.item)).toBe(true);
    expect(finished.item.setSaveDialogOptions).toHaveBeenCalledExactlyOnceWith({
      defaultPath: join("/pictures", "a.zip"), title: "Save download"
    });
    finished.done("cancelled");
    expect(titles()).toEqual([]);
    finished.done("completed");
    expect(titles()).toEqual(["下載完成"]);
    native.notifications[0]!.click();
    expect(native.showItemInFolder).toHaveBeenCalledExactlyOnceWith("/chosen/a.zip");
    companion.dispose();
    expect(acceptWorkspaceWebDownload(download().item)).toBe(false);
  });

  it("blocks a download the person did not start and always reports an interrupted one", async () => {
    const { companion } = setup({ systemNotifications: false });
    await companion.start();
    expect(acceptWorkspaceWebDownload(download(false).item)).toBe(false);
    const { done, item } = download();
    acceptWorkspaceWebDownload(item);
    done("completed");
    done("interrupted");
    expect(titles()).toEqual(["下載沒有完成"]);
    companion.dispose();
  });
});

describe("desktop companion preferences", () => {
  it("starts even when another app holds the saved shortcut", async () => {
    native.register.mockImplementation(() => false);
    const { call, companion } = setup({ windowToggleShortcut: "Command+Alt+H" });
    await companion.start();
    expect(await call("getDesktopCompanionStatus")).toMatchObject({
      windowToggleShortcutActive: false, loginItem: "off"
    });
    // Other preferences stay editable while the chord is taken.
    await expect(call("updateDesktopPreferences", {
      systemNotifications: false, autoUpdateExtensions: true, windowToggleShortcut: "Command+Alt+H"
    })).resolves.toMatchObject({ preferences: { systemNotifications: false } });
  });

  it("updates extensions once per launch unless that is off", async () => {
    const updates = (invoke: ReturnType<typeof setup>["invoke"]) =>
      invoke.mock.calls.filter(([command]) => command.type === "extensions");
    const on = setup();
    await on.companion.start();
    expect(updates(on.invoke)).toEqual([[{
      type: "extensions", command: { type: "update", operationId: expect.any(String) }
    }]]);
    const off = setup({ autoUpdateExtensions: false });
    await off.companion.start();
    expect(updates(off.invoke)).toEqual([]);
  });

  it("leaves the saved preferences alone when the system refuses a chord", async () => {
    const { call, companion, invoke } = setup({ windowToggleShortcut: "Command+Alt+H" });
    await companion.start();
    native.register.mockImplementation(() => false);
    await expect(call("updateDesktopPreferences", {
      systemNotifications: true, autoUpdateExtensions: true, windowToggleShortcut: "Command+Alt+J"
    })).rejects.toMatchObject({ code: "WINDOW_TOGGLE_SHORTCUT_UNAVAILABLE" });
    expect(invoke).not.toHaveBeenCalledWith(expect.objectContaining({ type: "desktopPreferencesReplace" }));
    expect(native.unregister).not.toHaveBeenCalled();
  });

  it("puts the previous chord back when saving fails", async () => {
    const { call, companion, invoke } = setup({ windowToggleShortcut: "Command+Alt+H" });
    await companion.start();
    invoke.mockRejectedValueOnce(new Error("disk full"));
    await expect(call("updateDesktopPreferences", {
      systemNotifications: true, autoUpdateExtensions: true, windowToggleShortcut: "Command+Alt+J"
    })).rejects.toThrow("disk full");
    expect(native.register.mock.calls.map(([accelerator]) => accelerator))
      .toEqual(["Command+Alt+H", "Command+Alt+J", "Command+Alt+H"]);
    companion.dispose();
    expect(native.unregister).toHaveBeenLastCalledWith("Command+Alt+H");
  });

  it("answers its own methods and forwards the rest", async () => {
    const { call, invoke } = setup();
    for (const waitingForRoom of [undefined, false, true]) await call("undoDeletion", waitingForRoom);
    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      { type: "deletionUndo" }, { type: "deletionUndo" }, { type: "deletionUndo", waitingForRoom: true }
    ]);
    expect(await call("getPlayTimeSummary")).toEqual({ type: "playTimeSummary" });
    expect(await call("getResourceUsage")).toMatchObject({
      roles: [{ roleId: "a", cpuPercent: 3, memoryBytes: 10_240 }]
    });
    expect(await call("listRoles")).toBe("fallback");
  });
});

describe("in-game extension menu", () => {
  const window = { isDestroyed: () => false };
  const extension = (letter: string, name: string, action: boolean, options: boolean) =>
    ({ action, extensionId: letter.repeat(32), name, options });

  it("offers only what each extension of this role can open", async () => {
    const { companion, input } = setup();
    input.extensions.menu.mockReturnValue({ window, extensions: [
      extension("a", "Block & Go", true, true), extension("b", "Reader", false, true)
    ] });
    companion.openExtensionMenu("a", 2);
    expect(input.extensions.menu).toHaveBeenCalledWith("a");
    const [{ popup, template }] = native.menus;
    expect(popup).toEqual({ window });
    expect(template.map((item) => item.label ?? item.type))
      .toEqual(["Block && Go", "開啟", "設定", "separator", "Reader", "設定"]);
    expect(template[0].enabled).toBe(false);
    template[1].click?.();
    expect(input.extensions.openPage).toHaveBeenLastCalledWith({ extensionId: "a".repeat(32), page: "action", roleId: "a" });
    template[5].click?.();
    expect(input.extensions.openPage).toHaveBeenLastCalledWith({ extensionId: "b".repeat(32), page: "options", roleId: "a" });
    expect(input.showNotice).not.toHaveBeenCalled();
  });

  it("says in the game that a page could not open", async () => {
    const { companion, input } = setup();
    companion.openExtensionMenu("a", 2);
    expect(native.menus).toEqual([]);
    input.extensions.menu.mockReturnValue({ window, extensions: [extension("a", "Reader", true, false)] });
    input.extensions.openPage.mockRejectedValue(new Error("stopped"));
    companion.openExtensionMenu("a", 2);
    native.menus[0].template[1].click?.();
    await vi.waitFor(() => expect(input.showNotice).toHaveBeenCalledExactlyOnceWith("a", 2, "無法開啟擴充功能"));
  });
});

describe("game screenshots", () => {
  it("saves the only visible role and says so in the page", async () => {
    const { companion, input, invoke } = setup();
    companion.captureFocusedRole();
    await vi.waitFor(() => expect(input.showNotice).toHaveBeenCalledExactlyOnceWith("a", 2, "已儲存截圖"));
    expect(invoke).toHaveBeenCalledWith({
      type: "roleScreenshotSave", roleId: "a", directory: "/pictures",
      pngBase64: Buffer.from("png").toString("base64")
    });
  });

  it("asks for a pane when several roles share the tab", async () => {
    const { companion, input, invoke, role, roles } = setup();
    roles.push(role("b"));
    companion.captureFocusedRole();
    await vi.waitFor(() => expect(input.onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "ROLE_SCREENSHOT_TARGET_REQUIRED" })
    ));
    input.focusedRole.mockReturnValue(role("b"));
    companion.captureFocusedRole();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith(expect.objectContaining({ roleId: "b" })));
  });

  it("reports an empty picture instead of saving it", async () => {
    const { companion, input, invoke, page } = setup();
    page.capturePage.mockResolvedValue({ isEmpty: () => true, toPNG: () => Buffer.alloc(0) });
    await expect(companion.captureRole("a", 2)).rejects.toMatchObject({ code: "ROLE_SCREENSHOT_EMPTY" });
    expect(input.showNotice).toHaveBeenCalledExactlyOnceWith("a", 2, "無法儲存截圖");
    expect(invoke).not.toHaveBeenCalled();
  });
});
