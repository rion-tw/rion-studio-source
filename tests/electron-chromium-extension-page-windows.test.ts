import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

import {
  ChromiumExtensionPageWindows,
  extensionPopupBounds
} from "../src/electron/main/chromiumExtensionPageWindows";

const id = "a".repeat(32);
const origin = `chrome-extension://${id}/`;
const area = { height: 900, width: 1440, x: 0, y: 25 };

class FakeContents extends EventEmitter {
  url = "";
  zoomLevel = 0;
  getZoomLevel = () => this.zoomLevel;
  setZoomLevel = vi.fn((level: number) => { this.zoomLevel = level; });
  load: (url: string) => Promise<void> = async () => undefined;
  openHandler!: (details: { url: string }) => { action: string };
  loadURL = vi.fn(async (url: string) => { await this.load(url); this.url = url; });
  getURL = () => this.url;
  setWindowOpenHandler = (handler: FakeContents["openHandler"]) => { this.openHandler = handler; };
}
let windowIds = 0;
class FakeWindow extends EventEmitter {
  readonly id = windowIds += 1;
  destroyed = false;
  focused = true;
  webContents = new FakeContents();
  show = vi.fn();
  setBounds = vi.fn();
  setParentWindow = vi.fn();
  constructor(readonly options: Record<string, unknown> = {}) { super(); }
  isDestroyed = () => this.destroyed;
  isFocused = () => this.focused;
  destroy = () => { this.destroyed = true; this.emit("closed"); };
}

function fixture(prepare: (window: FakeWindow) => void = () => undefined) {
  const windows: FakeWindow[] = [];
  const openExternal = vi.fn(async () => undefined);
  const onError = vi.fn();
  const onFocusChange = vi.fn();
  const pages = new ChromiumExtensionPageWindows({
    createWindow: (options) => {
      const window = new FakeWindow(options as Record<string, unknown>);
      prepare(window);
      windows.push(window);
      return window as never;
    },
    onError,
    onFocusChange,
    openExternal,
    pointer: () => ({ x: 700, y: 300 }),
    workArea: () => area
  });
  const session = {} as never;
  const parent = new FakeWindow();
  const page = (path: string, extensionId = id) => ({
    extensionId, extensionName: "Fixture", roleName: "Mage", session, url: `chrome-extension://${extensionId}/${path}`
  });
  const request = (opener: FakeWindow | null, url: string) =>
    pages.request(session, { extensionId: id, opener: (opener?.webContents ?? null) as never, url });
  return { onError, onFocusChange, openExternal, page, pages, parent, request, session, windows };
}
const event = (url: string, isMainFrame = true) => ({ isMainFrame, preventDefault: vi.fn(), url });

describe("extension popup placement", () => {
  it("follows the page's size within Chrome's limits and the display", () => {
    expect(extensionPopupBounds({ height: 200, width: 300.4 }, { x: 700, y: 300 }, area))
      .toEqual({ height: 200, width: 301, x: 550, y: 308 });
    expect(extensionPopupBounds({ height: 4_000, width: 4_000 }, { x: 1_430, y: 890 }, area))
      .toEqual({ height: 600, width: 800, x: 640, y: 325 });
    expect(extensionPopupBounds({ height: 0, width: 0 }, { x: 0, y: 0 }, area))
      .toEqual({ height: 25, width: 25, x: 0, y: 25 });
    expect(extensionPopupBounds({ height: 600, width: 800 }, { x: 5, y: 5 }, { height: 480, width: 640, x: 0, y: 0 }))
      .toEqual({ height: 480, width: 640, x: 0, y: 0 });
  });
});

describe("extension page windows", () => {
  it("keeps the extension and Role in the title when the page has its own", async () => {
    const { page, pages, parent, windows } = fixture();
    await pages.openPage(page("options.html"), parent as never);
    expect(windows[0]!.options.title).toBe("Fixture — Mage");
    const titled = event(`${origin}options.html`);
    windows[0]!.emit("page-title-updated", titled, "Options");
    expect(titled.preventDefault).toHaveBeenCalledOnce();
  });

  it("shows a sandboxed popup only after it loaded and closes it on blur", async () => {
    const f = fixture();
    await f.pages.openPopup(f.page("popup.html"), f.parent as never);
    const [popup] = f.windows;
    expect(popup.options).toMatchObject({
      frame: false, parent: f.parent, resizable: false, show: false, title: "Fixture — Mage",
      webPreferences: {
        contextIsolation: true, devTools: false, enablePreferredSizeMode: true, nodeIntegration: false,
        sandbox: true, session: f.session
      }
    });
    expect(popup.webContents.loadURL).toHaveBeenCalledWith(`${origin}popup.html`);
    expect(popup.show).toHaveBeenCalledOnce();
    popup.webContents.emit("preferred-size-changed", {}, { height: 200, width: 300 });
    expect(popup.setBounds).toHaveBeenCalledWith({ height: 200, width: 300, x: 550, y: 308 });
    popup.emit("blur");
    expect(popup.destroyed).toBe(true);
    expect(f.parent.listenerCount("closed")).toBe(0);
  });

  it("keeps one popup at a time and drops one whose role stopped while it loaded", async () => {
    const f = fixture();
    await f.pages.openPopup(f.page("popup.html"), f.parent as never);
    await f.pages.openPopup(f.page("popup.html"), f.parent as never);
    expect(f.windows.map((window) => window.destroyed)).toEqual([true, false]);

    const stopped = fixture((window) => {
      window.webContents.load = async () => { stopped.pages.closeSession(stopped.session); };
    });
    await stopped.pages.openPopup(stopped.page("popup.html"), stopped.parent as never);
    expect([stopped.windows[0].destroyed, stopped.windows[0].show.mock.calls.length]).toEqual([true, 0]);
  });

  it("closes with Escape, its parent and a lost page process", async () => {
    const f = fixture();
    const press = (window: FakeWindow, input: object) => {
      const pressed = { preventDefault: vi.fn() };
      window.webContents.emit("before-input-event", pressed, { type: "keyDown", key: "Escape", ...input });
      return pressed.preventDefault.mock.calls.length;
    };
    await f.pages.openPopup(f.page("popup.html"), f.parent as never);
    expect(press(f.windows[0], { isComposing: true })).toBe(0);
    expect([press(f.windows[0], {}), f.windows[0].destroyed]).toEqual([1, true]);
    await f.pages.openPage(f.page("options.html"), f.parent as never);
    expect(press(f.windows[1], {})).toBe(0);
    expect([press(f.windows[1], { key: "w", meta: true }), f.windows[1].destroyed]).toEqual([1, true]);
    await f.pages.openPage(f.page("options.html"), f.parent as never);
    f.windows[2].webContents.emit("render-process-gone");
    await f.pages.openPage(f.page("options.html"), f.parent as never);
    f.parent.emit("closed");
    expect(f.windows.every((window) => window.destroyed)).toBe(true);
  });

  it.each(["popup", "page"] as const)("keeps game-window menu shortcuts inside a %s", async (kind) => {
    const f = fixture();
    await (kind === "popup" ? f.pages.openPopup : f.pages.openPage)
      .call(f.pages, f.page("options.html"), f.parent as never);
    const { webContents } = f.windows[0]!;
    const press = (key: string, modifiers: object) => {
      const pressed = { preventDefault: vi.fn() };
      webContents.emit("before-input-event", pressed, { type: "keyDown", key, ...modifiers });
      return pressed.preventDefault.mock.calls.length;
    };
    for (const primary of [{ control: true }, { meta: true }]) {
      expect([press("+", { ...primary, shift: true }), press("=", primary), webContents.zoomLevel]).toEqual([1, 1, 1]);
      expect([press("-", primary), webContents.zoomLevel]).toEqual([1, 0.5]);
      expect([press("0", primary), webContents.zoomLevel]).toEqual([1, 0]);
    }
    for (const [key, limit] of [["=", 8.5], ["-", -7.5]] as const) {
      for (let index = 0; index < 40; index += 1) press(key, { control: true });
      expect(webContents.zoomLevel).toBe(limit);
    }
    webContents.setZoomLevel.mockClear();
    expect([press("k", { meta: true }), press("f", { control: true, meta: true })]).toEqual([1, 1]);
    // Typing, AltGr characters and the page's own shortcuts stay with the page.
    for (const [key, modifiers] of [
      ["=", {}], ["0", { shift: true }], ["-", { alt: true, control: true }], ["c", { meta: true }],
      ["k", { control: true }], ["K", { meta: true, shift: true }], ["f", { meta: true }], ["1", { meta: true }]
    ] as const) expect(press(key, modifiers)).toBe(0);
    expect(webContents.setZoomLevel).not.toHaveBeenCalled();
    expect(f.windows[0]!.destroyed).toBe(false);
  });

  it.each(["popup", "page"] as const)("answers menu commands for a %s", async (kind) => {
    const f = fixture();
    await (kind === "popup" ? f.pages.openPopup : f.pages.openPage)
      .call(f.pages, f.page("options.html"), f.parent as never);
    const [window] = f.windows;
    const { webContents } = window!;
    const run = (command: Parameters<typeof f.pages.runMenuCommand>[1]) =>
      [f.pages.runMenuCommand(window!, command), webContents.zoomLevel];
    expect([run("zoomIn"), run("zoomIn"), run("zoomOut"), run("zoomReset")])
      .toEqual([[true, 0.5], [true, 1], [true, 0.5], [true, 0]]);
    expect([run("quickAccess"), run("toggleFullscreen")]).toEqual([[true, 0], [true, 0]]);
    expect(f.pages.runMenuCommand(f.parent, "zoomIn")).toBe(false);
    window!.destroy();
    expect(f.pages.runMenuCommand(window!, "zoomIn")).toBe(false);
  });

  it("reports when a page takes the focus and when no page has it any more", async () => {
    const f = fixture();
    await f.pages.openPage(f.page("options.html"), f.parent as never);
    await f.pages.openPage(f.page("options.html", "b".repeat(32)), f.parent as never);
    const [first, second] = f.windows;
    first!.emit("focus");
    // A platform may report the next window's focus before this one's blur.
    second!.emit("focus");
    first!.emit("blur");
    expect(f.onFocusChange.mock.calls).toEqual([[true]]);
    second!.emit("blur");
    first!.emit("focus");
    f.pages.closeSession(f.session);
    expect(f.onFocusChange.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  it("reuses one page window per extension and keeps the page's own hash", async () => {
    const f = fixture();
    await f.pages.openPage(f.page("options.html"), f.parent as never);
    const [options] = f.windows;
    expect(options.options).toMatchObject({ height: 680, width: 900, x: 270, y: 135 });
    options.webContents.url = `${origin}options.html#filters`;
    await f.pages.openPage(f.page("options.html"), f.parent as never);
    expect(options.webContents.loadURL).toHaveBeenCalledTimes(1);
    await f.pages.openPage(f.page("dashboard.html"), f.parent as never);
    expect(options.webContents.loadURL).toHaveBeenLastCalledWith(`${origin}dashboard.html`);
    expect([f.windows.length, options.show.mock.calls.length]).toEqual([1, 3]);
    await f.pages.openPage(f.page("options.html", "b".repeat(32)), f.parent as never);
    expect(f.windows).toHaveLength(2);
  });

  it("fails closed when a page cannot load, but accepts a page that redirects itself", async () => {
    const failed = fixture((window) => { window.webContents.load = async () => { throw Object.assign(new Error(), { errno: -6 }); }; });
    await expect(failed.pages.openPopup(failed.page("missing.html"), failed.parent as never))
      .rejects.toMatchObject({ code: "EXTENSIONS_PAGE_UNAVAILABLE" });
    expect(failed.windows[0].destroyed).toBe(true);
    const redirected = fixture((window) => { window.webContents.load = async () => { throw Object.assign(new Error(), { errno: -3 }); }; });
    await redirected.pages.openPage(redirected.page("options.html"), redirected.parent as never);
    expect(redirected.windows[0].show).toHaveBeenCalledOnce();
  });

  it("keeps navigation inside the extension and sends focused web links to the browser", async () => {
    const f = fixture();
    await f.pages.openPopup(f.page("popup.html"), f.parent as never);
    const [popup] = f.windows;
    const own = event(`${origin}next.html`);
    popup.webContents.emit("will-navigate", own);
    expect(own.preventDefault).not.toHaveBeenCalled();
    const web = event("https://example.com/help");
    popup.webContents.emit("will-navigate", web);
    expect(web.preventDefault).toHaveBeenCalledOnce();
    expect(f.openExternal.mock.calls).toEqual([["https://example.com/help"]]);
    expect(popup.webContents.openHandler({ url: "file:///etc/passwd" })).toEqual({ action: "deny" });
    popup.focused = false;
    popup.webContents.openHandler({ url: "https://example.com/background" });
    expect(f.openExternal).toHaveBeenCalledTimes(1);
    popup.focused = true;
    popup.webContents.openHandler({ url: `${origin}options.html` });
    await vi.waitFor(() => expect(f.windows[1]?.show).toHaveBeenCalledOnce());
  });

  it("lets a service worker open one page only after a person opened the extension", async () => {
    const f = fixture();
    expect(f.request(null, `${origin}welcome.html`)).toBe(false);
    await f.pages.openPopup(f.page("popup.html"), f.parent as never);
    f.windows[0].destroy();
    expect(f.request(null, "https://example.com/")).toBe(false);
    expect(f.request(null, `${origin}options.html`)).toBe(true);
    await vi.waitFor(() => expect(f.windows[1]?.show).toHaveBeenCalledOnce());
    expect(f.request(null, `${origin}options.html`)).toBe(false);
    expect(f.request(f.windows[1], "https://example.com/")).toBe(true);
    f.windows[1].focused = false;
    expect(f.request(f.windows[1], `${origin}other.html`)).toBe(false);
    expect(f.request(new FakeWindow(), `${origin}other.html`)).toBe(false);
  });

  it("moves a page with its role and closes everything with the session", async () => {
    const f = fixture();
    const next = new FakeWindow();
    await f.pages.openPage(f.page("options.html"), f.parent as never);
    await f.pages.openPopup(f.page("popup.html"), f.parent as never);
    f.pages.reparent(f.session, f.parent as never, next as never);
    expect(f.windows[0].setParentWindow).toHaveBeenCalledWith(next);
    expect(f.windows[1].destroyed).toBe(true);
    f.parent.emit("closed");
    expect(f.windows[0].destroyed).toBe(false);
    f.pages.closeSession(f.session);
    expect(f.windows[0].destroyed).toBe(true);
    expect(f.request(null, `${origin}options.html`)).toBe(false);
    expect(next.listenerCount("closed")).toBe(0);
  });
});
