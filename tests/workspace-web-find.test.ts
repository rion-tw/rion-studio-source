// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChromiumWorkspaceWebFind, isWorkspaceWebFindShortcut } from
  "../src/electron/main/chromiumWorkspaceWebFind";
import { workspaceWebChromeCopy } from "../src/electron/main/workspaceWebStatus";
import { parseWorkspaceWebChromeAction } from "../src/shared/workspaceWebChrome";
import { renderWorkspaceWebChrome } from "../src/shared/workspaceWebChromePresentation";
import {
  installWorkspaceWebFind,
  parseWorkspaceWebFindUpdate,
  WORKSPACE_WEB_FIND_CHANNEL
} from "../src/shared/workspaceWebFind";

const identity = { surfaceId: "web", generation: 1 };

describe("find row", () => {
  const byId = <Element extends HTMLElement>(id: string) =>
    document.querySelector<Element>(`#${id}`)!;
  const send = vi.fn();
  let controls: ReturnType<typeof installWorkspaceWebFind>;

  beforeEach(() => {
    const shell = new DOMParser().parseFromString(
      readFileSync("src/renderer/runtime-web-chrome-electron.html", "utf8"), "text/html");
    document.body.innerHTML = shell.body.innerHTML;
    send.mockClear();
    controls = installWorkspaceWebFind({
      addressForm: byId("location-form"),
      close: byId("find-close"),
      form: byId("find-form"),
      input: byId("find-text"),
      next: byId("find-next"),
      open: byId("find"),
      previous: byId("find-previous"),
      status: byId("find-status")
    }, send);
    renderWorkspaceWebChrome({
      ...identity, canGoBack: false, canGoForward: false, labels: workspaceWebChromeCopy("en"),
      language: "en", resolvedTheme: "light", url: "https://fixture.test/"
    }, null);
  });

  const type = (text: string) => {
    byId<HTMLInputElement>("find-text").value = text;
    byId("find-text").dispatchEvent(new Event("input"));
  };
  const key = (init: KeyboardEventInit) =>
    byId("find-text").dispatchEvent(new KeyboardEvent("keydown", { cancelable: true, ...init }));
  const result = (activeMatch: number, matches: number) =>
    controls.update({ ...identity, type: "result", activeMatch, matches });

  it("replaces the address, searches while typing and walks both ways", () => {
    controls.update({ ...identity, type: "open" });
    expect(byId("location-form").hidden).toBe(true);
    expect(byId("find-form").hidden).toBe(false);
    expect(document.activeElement).toBe(byId("find-text"));
    type("boss");
    expect(send).toHaveBeenLastCalledWith({ text: "boss", forward: true, restart: true });
    result(1, 12);
    expect(byId("find-status").textContent).toBe("1/12");
    key({ key: "Enter" });
    expect(send).toHaveBeenLastCalledWith({ text: "boss", forward: true, restart: false });
    key({ key: "Enter", shiftKey: true });
    byId("find-previous").click();
    expect(send).toHaveBeenLastCalledWith({ text: "boss", forward: false, restart: false });
    type("bossx");
    result(0, 0);
    expect(byId("find-status").textContent).toBe("No matches");
    expect(byId<HTMLButtonElement>("find-next").disabled).toBe(true);
  });

  it("starts over on a new page and ends on Escape", () => {
    byId("find").click();
    type("boss");
    result(3, 5);
    controls.navigated();
    expect(byId("find-status").textContent).toBe("");
    // A result of the previous document has nothing to describe any more.
    result(3, 5);
    expect(byId("find-status").textContent).toBe("");
    key({ key: "Enter" });
    expect(send).toHaveBeenLastCalledWith({ text: "boss", forward: true, restart: true });
    key({ key: "Escape" });
    expect(send).toHaveBeenLastCalledWith(null);
    expect(byId("location-form").hidden).toBe(false);
    expect(byId("find").getAttribute("aria-expanded")).toBe("false");
  });

  it("clears the matches without leaving the row when the text is emptied", () => {
    byId("find").click();
    type("boss");
    result(1, 2);
    type("");
    expect(send).toHaveBeenLastCalledWith({ text: "", forward: true, restart: true });
    expect(byId("find-status").textContent).toBe("");
    expect(byId("find-form").hidden).toBe(false);
  });

  it("waits for an input method to commit", () => {
    byId("find").click();
    byId<HTMLInputElement>("find-text").value = "ㄅ";
    byId("find-text").dispatchEvent(new InputEvent("input", { isComposing: true }));
    key({ key: "Enter", isComposing: true });
    expect(send).not.toHaveBeenCalled();
    byId<HTMLInputElement>("find-text").value = "寶";
    byId("find-text").dispatchEvent(new CompositionEvent("compositionend"));
    expect(send).toHaveBeenCalledExactlyOnceWith({ text: "寶", forward: true, restart: true });
  });
});

describe("find contract", () => {
  it("accepts exact requests and updates only", () => {
    const find = { text: "a", forward: true, restart: false };
    expect(parseWorkspaceWebChromeAction({ ...identity, type: "find", find }))
      .toEqual({ ...identity, type: "find", find });
    expect(parseWorkspaceWebChromeAction({ ...identity, type: "findClose" }))
      .toEqual({ ...identity, type: "findClose" });
    for (const invalid of [undefined, { ...find, text: "a".repeat(257) }, { ...find, extra: 1 }]) {
      expect(parseWorkspaceWebChromeAction({ ...identity, type: "find", find: invalid })).toBeNull();
    }
    expect(parseWorkspaceWebChromeAction({ ...identity, type: "reload", find })).toBeNull();
    const update = { ...identity, type: "result", activeMatch: 1, matches: 2 };
    expect(parseWorkspaceWebFindUpdate(update)).toEqual(update);
    expect(parseWorkspaceWebFindUpdate({ ...update, matches: -1 })).toBeNull();
    expect(parseWorkspaceWebFindUpdate({ ...identity, type: "open", matches: 1 })).toBeNull();
  });
});

describe.each(["darwin", "win32"] as const)("find on %s", (platform) => {
  const press = (init: object = {}) => ({
    alt: false, code: "KeyF", control: platform === "win32", isAutoRepeat: false, key: "f",
    meta: platform === "darwin", shift: false, type: "keyDown", ...init
  });
  function contents() {
    const listeners = new Map<string, (...values: unknown[]) => void>();
    return {
      emit: (event: string, ...values: unknown[]) => listeners.get(event)?.(...values),
      findInPage: vi.fn(() => 7), focus: vi.fn(), isDestroyed: () => false, listeners,
      on: (event: string, listener: () => void) => { listeners.set(event, listener); },
      removeListener: (event: string) => { listeners.delete(event); },
      send: vi.fn(), stopFindInPage: vi.fn()
    };
  }

  it("recognizes only the platform shortcut", () => {
    expect(isWorkspaceWebFindShortcut(platform, press())).toBe(true);
    // Bopomofo reports the symbol on the key, not the letter.
    expect(isWorkspaceWebFindShortcut(platform, press({ key: "ㄑ" }))).toBe(true);
    for (const other of [{ shift: true }, { alt: true }, { control: true, meta: true }, { type: "keyUp" },
      { control: platform === "darwin", meta: platform === "win32" }, { code: "KeyG", key: "g" }]) {
      expect(isWorkspaceWebFindShortcut(platform, press(other))).toBe(false);
    }
  });

  it("moves the keyboard to the shell and back, and drops superseded results", () => {
    const page = contents();
    const shell = contents();
    let canOpen = false;
    const find = new ChromiumWorkspaceWebFind({
      ...identity, canOpen: () => canOpen, page: page as never, platform, shell: shell as never
    });
    const event = { preventDefault: vi.fn() };
    page.emit("before-input-event", event, press());
    expect(event.preventDefault).not.toHaveBeenCalled();
    canOpen = true;
    page.emit("before-input-event", event, press());
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(shell.focus).toHaveBeenCalledOnce();
    expect(shell.send).toHaveBeenLastCalledWith(WORKSPACE_WEB_FIND_CHANNEL, { ...identity, type: "open" });
    find.apply({ text: "boss", forward: true, restart: true });
    expect(page.findInPage).toHaveBeenCalledExactlyOnceWith("boss", { forward: true, findNext: true });
    shell.send.mockClear();
    page.emit("found-in-page", {}, { requestId: 6, activeMatchOrdinal: 1, matches: 1 });
    expect(shell.send).not.toHaveBeenCalled();
    page.emit("found-in-page", {}, { requestId: 7, activeMatchOrdinal: 2, matches: 9 });
    expect(shell.send).toHaveBeenCalledExactlyOnceWith(WORKSPACE_WEB_FIND_CHANNEL,
      { ...identity, type: "result", activeMatch: 2, matches: 9 });
    find.apply({ text: "", forward: true, restart: true });
    find.apply(null);
    find.focusPage();
    expect(page.stopFindInPage).toHaveBeenCalledTimes(2);
    expect(page.focus).toHaveBeenCalledOnce();
    find.dispose();
    expect(page.listeners.size + shell.listeners.size).toBe(0);
  });
});
