import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

import { RionActionAPI } from "../third_party/electron-chrome-extensions/src/browser/api/rion-action";
import {
  extensionOptionsUrl,
  extensionPageUrl,
  RionPagesAPI
} from "../third_party/electron-chrome-extensions/src/browser/api/rion-pages";

const id = "a".repeat(32);
const origin = `chrome-extension://${id}/`;
const extensionWith = (manifest: object) => ({ id, name: "Fixture", url: origin, manifest }) as never;

function fixture(manifest: object = { action: { default_popup: "popup.html" }, options_page: "options.html" }) {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const sendEvent = vi.fn();
  const extensions = new EventEmitter();
  const store = Object.assign(new EventEmitter(), {
    getTabById: (tabId: number) => tabId === 10 ? {} : undefined,
    tabDetailsCache: new Map([[10, { id: 10, url: "https://game.test/" }]])
  });
  const ctx = { session: { extensions }, store, router: {
    sendEvent,
    apiHandler: () => (name: string, callback: (...args: unknown[]) => unknown) => handlers.set(name, callback)
  } };
  const openPage = vi.fn(() => true);
  const action = new RionActionAPI(ctx as never);
  new RionPagesAPI(ctx as never, openPage);
  const extension = extensionWith(manifest);
  const call = (name: string, ...args: unknown[]) =>
    handlers.get(name)!({ type: "service-worker", sender: {}, extension }, ...args);
  const callFrom = (sender: object, name: string, ...args: unknown[]) =>
    handlers.get(name)!({ type: "frame", sender, extension }, ...args);
  return { action, call, callFrom, extension, extensions, openPage, sendEvent, store };
}

describe("extension toolbar state", () => {
  it("starts from the manifest and lets the extension change its popup", () => {
    const f = fixture();
    expect(f.action.inspect(f.extension, 10)).toEqual({ enabled: true, popupUrl: `${origin}popup.html` });
    f.call("action.setPopup", { popup: "/pages/other.html?tab=1" });
    expect(f.call("action.getPopup", {})).toBe(`${origin}pages/other.html?tab=1`);
    f.call("action.setPopup", { popup: "", tabId: 10 });
    expect(f.action.inspect(f.extension, 10)?.popupUrl).toBeNull();
    expect(f.action.inspect(f.extension)?.popupUrl).toBe(`${origin}pages/other.html?tab=1`);
  });

  it("keeps a tab's own state only until its next document", () => {
    const f = fixture();
    const tab = Object.assign(new EventEmitter(), { id: 10 });
    f.store.emit("tab-added", tab);
    f.call("action.disable", 10);
    expect([f.call("action.isEnabled", 10), f.call("action.isEnabled")]).toEqual([false, true]);
    tab.emit("did-navigate");
    expect(f.call("action.isEnabled", 10)).toBe(true);
    f.call("action.disable");
    expect(f.call("action.isEnabled", 10)).toBe(false);
    f.extensions.emit("extension-unloaded", {}, { id });
    expect(f.call("action.isEnabled", 10)).toBe(true);
  });

  it("rejects foreign popups, unknown tabs and extensions without a button", () => {
    const f = fixture();
    for (const popup of ["https://example.com/", `chrome-extension://${"b".repeat(32)}/popup.html`, 7]) {
      expect(() => f.call("action.setPopup", { popup })).toThrow("RION_EXTENSION_ACTION_POPUP_INVALID");
    }
    expect(() => f.call("action.disable", 99)).toThrow("RION_EXTENSION_ACTION_TAB_NOT_FOUND");
    expect(fixture({}).action.inspect(extensionWith({}))).toBeNull();
  });

  it("reports a click with the Role's tab only", () => {
    const f = fixture({ action: {} });
    expect(f.action.inspect(f.extension, 10)).toEqual({ enabled: true, popupUrl: null });
    f.action.click(id, { id: 10 } as never);
    expect(f.sendEvent.mock.calls).toEqual([[id, "action.onClicked", { id: 10, url: "https://game.test/" }]]);
    f.action.click(id, { id: 11 } as never);
    expect(f.sendEvent).toHaveBeenCalledTimes(1);
  });
});

describe("extension page requests", () => {
  it("resolves only pages of exactly this extension", () => {
    const extension = extensionWith({});
    expect(extensionPageUrl(extension, "../a.html#top")).toBe(`${origin}a.html#top`);
    for (const path of [undefined, "", "https://example.com/", "//evil/a.html", `chrome-extension://${"b".repeat(32)}/`]) {
      expect(extensionPageUrl(extension, path)).toBeNull();
    }
    expect(extensionOptionsUrl(extensionWith({ options_ui: { page: "ui.html" }, options_page: "old.html" })))
      .toBe(`${origin}ui.html`);
    expect(extensionOptionsUrl(extension)).toBeNull();
  });

  it("forwards its own pages and web links with their exact opener", () => {
    const f = fixture();
    const opener = {};
    f.callFrom(opener, "runtime.openOptionsPage");
    expect(f.openPage).toHaveBeenLastCalledWith({ extension: f.extension, opener, url: `${origin}options.html` });
    expect(f.call("tabs.create", { url: "welcome.html" }))
      .toEqual({ active: true, id: -1, index: -1, url: `${origin}welcome.html`, windowId: -1 });
    expect(f.openPage).toHaveBeenLastCalledWith({ extension: f.extension, opener: null, url: `${origin}welcome.html` });
    f.callFrom(opener, "tabs.create", { url: "https://example.com/help" });
    expect(f.openPage).toHaveBeenLastCalledWith({ extension: f.extension, opener, url: "https://example.com/help" });
  });

  it("reports refused and unsupported requests as unavailable", () => {
    const f = fixture();
    for (const details of [undefined, {}, { url: "http://example.com/" }, { url: "javascript:alert(1)" }]) {
      expect(() => f.call("tabs.create", details)).toThrow("RION_EXTENSION_API_UNAVAILABLE:tabs.create");
    }
    expect(f.openPage).not.toHaveBeenCalled();
    f.openPage.mockReturnValue(false);
    expect(() => f.call("tabs.create", { url: "https://example.invalid/" }))
      .toThrow("RION_EXTENSION_API_UNAVAILABLE:tabs.create");
    expect(() => f.call("runtime.openOptionsPage")).toThrow("RION_EXTENSION_API_UNAVAILABLE:runtime.openOptionsPage");
    expect(() => fixture({}).call("runtime.openOptionsPage")).toThrow("RION_EXTENSION_OPTIONS_PAGE_MISSING");
  });
});
