import type {
  BaseWindow,
  BrowserWindow,
  BrowserWindowConstructorOptions,
  Point,
  Rectangle,
  Session,
  Size,
  WebContents
} from "electron";

import type { ApplicationShortcutCommand } from "../../shared/types";
import { RionBridgeError } from "../ipc/errors";
import { buildUnprivilegedRemoteContentWebPreferences } from "./security";

// Chrome's own limits for a toolbar popup.
const POPUP_MINIMUM = 25;
const POPUP_MAXIMUM: Size = Object.freeze({ height: 600, width: 800 });
const POPUP_POINTER_GAP = 8;
const PAGE_SIZE: Size = Object.freeze({ height: 680, width: 900 });
const ERR_ABORTED = -3;
// The half steps of Electron's own zoom roles, within Chromium's 25% to 500%.
const ZOOM_STEPS: ReadonlyMap<string, number> = new Map([["+", 0.5], ["=", 0.5], ["-", -0.5]]);
const ZOOM_LEVEL_MINIMUM = -7.5;
const ZOOM_LEVEL_MAXIMUM = 8.5;

export type ExtensionPageMenuCommand = ApplicationShortcutCommand | "quickAccess";

export interface ExtensionPage {
  readonly extensionId: string;
  readonly extensionName: string;
  readonly roleName: string;
  readonly session: Session;
  readonly url: string;
}

export interface ExtensionPageWindowsInput {
  readonly createWindow: (options: BrowserWindowConstructorOptions) => BrowserWindow;
  readonly onError: (error: unknown) => void;
  /** Reports whether one of these windows, instead of a game window, has the focus. */
  readonly onFocusChange?: (focused: boolean) => void;
  readonly openExternal: (url: string) => Promise<void>;
  readonly pointer: () => Point;
  readonly workArea: (point: Point) => Rectangle;
}

interface PageWindow {
  readonly kind: "popup" | "page";
  readonly page: ExtensionPage;
  readonly window: BrowserWindow;
  parent: BaseWindow;
  readonly parentClosed: () => void;
}

export function extensionPageError(code: string, message: string): RionBridgeError {
  return new RionBridgeError({ code, message });
}

const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.max(minimum, Math.min(value, Math.max(minimum, maximum)));

/** Places a popup next to the pointer that opened it, inside the display. */
export function extensionPopupBounds(preferred: Size, anchor: Point, area: Rectangle): Rectangle {
  const width = clamp(Math.ceil(preferred.width), POPUP_MINIMUM, Math.min(POPUP_MAXIMUM.width, area.width));
  const height = clamp(Math.ceil(preferred.height), POPUP_MINIMUM, Math.min(POPUP_MAXIMUM.height, area.height));
  return {
    height,
    width,
    x: Math.round(clamp(anchor.x - width / 2, area.x, area.x + area.width - width)),
    y: Math.round(clamp(anchor.y + POPUP_POINTER_GAP, area.y, area.y + area.height - height))
  };
}

/**
 * Owns every window that shows an extension's popup or its other pages. A
 * window lives no longer than the Role Session whose extension it shows.
 */
export class ChromiumExtensionPageWindows {
  readonly #input: ExtensionPageWindowsInput;
  readonly #windows = new Set<PageWindow>();
  #focused: PageWindow | null = null;
  /**
   * The extension a person last opened in a Session. Its service worker may
   * answer that by opening one page; at any other time it may not.
   */
  readonly #answers = new WeakMap<Session, Readonly<{ page: ExtensionPage; parent: BaseWindow }>>();

  constructor(input: ExtensionPageWindowsInput) {
    this.#input = input;
  }

  /** Lets the extension answer a click on its button with one page. */
  allowAnswer(page: ExtensionPage, parent: BaseWindow): void {
    this.#answers.set(page.session, Object.freeze({ page, parent }));
  }

  async openPopup(page: ExtensionPage, parent: BaseWindow): Promise<void> {
    for (const entry of [...this.#windows]) if (entry.kind === "popup") this.#destroy(entry);
    const anchor = this.#input.pointer();
    const entry = this.#create("popup", page, parent, {
      frame: false,
      height: POPUP_MINIMUM,
      maximizable: false,
      minimizable: false,
      movable: false,
      resizable: false,
      skipTaskbar: true,
      // A Windows resize border would be counted in the popup's own size.
      thickFrame: false,
      width: POPUP_MINIMUM
    });
    const { window } = entry;
    window.webContents.on("preferred-size-changed", (_event, size) => {
      if (!window.isDestroyed()) {
        window.setBounds(extensionPopupBounds(size, anchor, this.#input.workArea(anchor)));
      }
    });
    this.allowAnswer(page, parent);
    if (!await this.#load(entry)) return;
    window.on("blur", () => this.#destroy(entry));
    window.show();
  }

  async openPage(page: ExtensionPage, parent: BaseWindow): Promise<void> {
    const open = [...this.#windows].find((entry) => entry.kind === "page" &&
      entry.page.session === page.session && entry.page.extensionId === page.extensionId);
    if (open) {
      const current = open.window.webContents.getURL();
      // An options page keeps its own position in the hash.
      if (current !== page.url && (page.url.includes("#") || current.split("#")[0] !== page.url)) {
        await this.#load(open, page.url);
      }
      if (!open.window.isDestroyed()) open.window.show();
      return;
    }
    const area = this.#input.workArea(this.#input.pointer());
    const width = Math.min(PAGE_SIZE.width, area.width);
    const height = Math.min(PAGE_SIZE.height, area.height);
    const entry = this.#create("page", page, parent, {
      height,
      minHeight: Math.min(240, height),
      minWidth: Math.min(320, width),
      width,
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.round(area.y + (area.height - height) / 2)
    });
    if (await this.#load(entry)) entry.window.show();
  }

  /**
   * Answers an application menu command for the page that has the focus: zoom
   * applies to the page, and what only a game window has does nothing.
   */
  runMenuCommand(
    focusedWindow: Readonly<{ id: number }>,
    command: ExtensionPageMenuCommand
  ): boolean {
    const entry = [...this.#windows].find(({ window }) =>
      !window.isDestroyed() && window.id === focusedWindow.id);
    if (!entry) return false;
    if (command === "zoomIn") this.#zoom(entry, 0.5);
    else if (command === "zoomOut") this.#zoom(entry, -0.5);
    else if (command === "zoomReset") this.#zoom(entry, null);
    return true;
  }

  /** Decides one request that comes from an extension itself. */
  request(session: Session, request: Readonly<{
    extensionId: string;
    opener: WebContents | null;
    url: string;
  }>): boolean {
    const { extensionId, opener, url } = request;
    const from = opener && [...this.#windows].find((entry) =>
      entry.page.session === session && entry.page.extensionId === extensionId &&
      !entry.window.isDestroyed() && entry.window.webContents === opener);
    if (from) return from.window.isFocused() && this.#follow(from, url);
    const answer = opener ? undefined : this.#answers.get(session);
    if (
      !answer || answer.page.extensionId !== extensionId || answer.parent.isDestroyed() ||
      !url.startsWith(`chrome-extension://${extensionId}/`)
    ) return false;
    this.#answers.delete(session);
    this.#open({ ...answer.page, url }, answer.parent);
    return true;
  }

  /** Keeps pages with the Role when its native parent changes. */
  reparent(session: Session, previous: BaseWindow, next: BaseWindow): void {
    const answer = this.#answers.get(session);
    if (answer?.parent === previous) this.allowAnswer(answer.page, next);
    for (const entry of [...this.#windows]) {
      if (entry.page.session !== session || entry.parent !== previous) continue;
      if (entry.kind === "popup" || entry.window.isDestroyed()) {
        this.#destroy(entry);
        continue;
      }
      previous.removeListener("closed", entry.parentClosed);
      next.once("closed", entry.parentClosed);
      entry.parent = next;
      entry.window.setParentWindow(next as BrowserWindow);
    }
  }

  closeSession(session: Session): void {
    this.#answers.delete(session);
    for (const entry of [...this.#windows]) {
      if (entry.page.session === session) this.#destroy(entry);
    }
  }

  #create(
    kind: PageWindow["kind"],
    page: ExtensionPage,
    parent: BaseWindow,
    options: BrowserWindowConstructorOptions
  ): PageWindow {
    const window = this.#input.createWindow({
      ...options,
      autoHideMenuBar: true,
      fullscreenable: false,
      // Child windows accept a BaseWindow parent; Electron's types lag behind.
      parent: parent as BrowserWindow,
      show: false,
      title: `${page.extensionName} — ${page.roleName}`,
      webPreferences: {
        ...buildUnprivilegedRemoteContentWebPreferences(),
        enablePreferredSizeMode: kind === "popup",
        session: page.session
      }
    });
    const entry: PageWindow = {
      kind, page, parent, window, parentClosed: () => this.#destroy(entry)
    };
    this.#windows.add(entry);
    parent.once("closed", entry.parentClosed);
    window.once("closed", () => this.#forget(entry));
    window.on("focus", () => this.#setFocused(entry));
    window.on("blur", () => { if (this.#focused === entry) this.#setFocused(null); });
    this.#fence(entry);
    return entry;
  }

  /** Only this extension's own pages load here; web links go to the browser. */
  #fence(entry: PageWindow): void {
    const { webContents } = entry.window;
    const own = `chrome-extension://${entry.page.extensionId}/`;
    const guard = (event: Electron.Event<{ isMainFrame: boolean; url: string }>): void => {
      if (!event.isMainFrame || event.url.startsWith(own)) return;
      event.preventDefault();
      if (entry.window.isFocused()) this.#follow(entry, event.url);
    };
    webContents.on("will-navigate", guard);
    webContents.on("will-redirect", guard);
    webContents.setWindowOpenHandler(({ url }) => {
      if (entry.window.isFocused()) this.#follow(entry, url);
      return { action: "deny" };
    });
    webContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || input.isComposing) return;
      const key = input.key.toLowerCase();
      const chord = !input.alt && (input.control || input.meta);
      const closes = entry.kind === "popup" ? input.key === "Escape" : key === "w" && chord && !input.shift;
      if (closes) {
        event.preventDefault();
        this.#destroy(entry);
        return;
      }
      if (!chord) return;
      // The application menu would send these to a game window. Zoom belongs to
      // the page here, and the macOS Quick Open and full screen do nothing.
      const step = ZOOM_STEPS.get(key);
      const ignored = input.meta && !input.shift && key === (input.control ? "f" : "k");
      if (step === undefined && key !== "0" && !ignored) return;
      event.preventDefault();
      if (step !== undefined) this.#zoom(entry, step);
      else if (key === "0") this.#zoom(entry, null);
    });
    // The window title names the extension and the Role, not the page.
    entry.window.on("page-title-updated", (event) => event.preventDefault());
    // The window has no prompt to show, so an unsaved page may not hold it open.
    webContents.on("will-prevent-unload", (event) => event.preventDefault());
    webContents.on("render-process-gone", () => this.#destroy(entry));
  }

  /** Moves the page's zoom by one step, or resets it. */
  #zoom({ window: { webContents } }: PageWindow, step: number | null): void {
    webContents.setZoomLevel(step === null ? 0
      : clamp(webContents.getZoomLevel() + step, ZOOM_LEVEL_MINIMUM, ZOOM_LEVEL_MAXIMUM));
  }

  #setFocused(entry: PageWindow | null): void {
    const changed = (this.#focused === null) !== (entry === null);
    this.#focused = entry;
    if (changed) this.#input.onFocusChange?.(entry !== null);
  }

  #follow(entry: PageWindow, url: string): boolean {
    if (url.startsWith(`chrome-extension://${entry.page.extensionId}/`)) {
      this.#open({ ...entry.page, url }, entry.parent);
      return true;
    }
    if (!URL.canParse(url) || new URL(url).protocol !== "https:") return false;
    void this.#input.openExternal(url).catch(this.#input.onError);
    return true;
  }

  #open(page: ExtensionPage, parent: BaseWindow): void {
    void this.openPage(page, parent).catch(this.#input.onError);
  }

  /** EventBound: Chromium's own load terminal settles this, never elapsed time. */
  async #load(entry: PageWindow, url = entry.page.url): Promise<boolean> {
    try {
      await entry.window.webContents.loadURL(url);
    } catch (error) {
      if (entry.window.isDestroyed()) return false;
      // The page replaced its own navigation while it was starting.
      if ((error as { errno?: unknown }).errno !== ERR_ABORTED) {
        this.#destroy(entry);
        throw extensionPageError("EXTENSIONS_PAGE_UNAVAILABLE", "The extension page could not be loaded.");
      }
    }
    return !entry.window.isDestroyed();
  }

  #forget(entry: PageWindow): void {
    if (this.#focused === entry) this.#setFocused(null);
    this.#windows.delete(entry);
    entry.parent.removeListener("closed", entry.parentClosed);
  }

  #destroy(entry: PageWindow): void {
    this.#forget(entry);
    if (!entry.window.isDestroyed()) entry.window.destroy();
  }
}
