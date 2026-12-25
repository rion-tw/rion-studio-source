import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";

import { ChromiumExtensionSessions } from "../src/electron/main/chromiumExtensionSessions";
import type { OpenRionExtensionPage } from
  "../third_party/electron-chrome-extensions/src/browser/api/rion-pages";

const id = "a".repeat(32);
const origin = `chrome-extension://${id}/`;

async function fixture() {
  const manifest = { action: {}, options_page: "options.html" };
  const extensions = Object.assign(new EventEmitter(), {
    current: [{ id, manifest, name: "Fixture", url: origin }] as { id: string; manifest: object; name: string; url: string }[],
    getAllExtensions: () => extensions.current,
    getExtension: (wanted: string) => extensions.current.find((extension) => extension.id === wanted) ?? null,
    removeExtension: (removed: string) => {
      extensions.current = extensions.current.filter((extension) => extension.id !== removed);
      extensions.emit("extension-unloaded", {}, { id: removed });
    }
  });
  const wake = vi.fn(async (): Promise<unknown> => { throw new Error("no worker"); });
  const session = { extensions, serviceWorkers: Object.assign(new EventEmitter(), { startWorkerForScope: wake }) };
  const loaded = extensions.current;
  const core = { invoke: vi.fn(async (input: { type: string; command?: { type: string } }) => input.type === "roleGet"
    ? { name: "Mage" }
    : { snapshot: { installed: [] }, lease: input.command?.type === "acquire" ? { extensionIds: [], leaseId: "lease", roleId: "role" } : null }) };
  const action = { enabled: true, popupUrl: `${origin}popup.html` as string | null };
  const host = {
    addTab: vi.fn(), clickAction: vi.fn(), inspectAction: vi.fn(() => action), moveTab: vi.fn(), removeTab: vi.fn()
  };
  const pageWindows = {
    allowAnswer: vi.fn(), closeSession: vi.fn(), openPage: vi.fn(async () => undefined),
    openPopup: vi.fn(async () => undefined), reparent: vi.fn(), request: vi.fn(() => true)
  };
  let openPage!: OpenRionExtensionPage;
  const sessions = new ChromiumExtensionSessions(core as never, {
    createCompatibilityHost: (_session, _ready, open) => { openPage = open; return host; },
    pageWindows: pageWindows as never
  });
  const handle = { chromiumUserDataDir: "/role", roleId: "role", session } as never;
  const surface = { contents: {}, window: { name: "game" } };
  await sessions.prepare(handle, surface);
  extensions.current = loaded;
  return { action, extensions, handle, host, openPage, pageWindows, session, sessions, surface, wake };
}
const target = (session: unknown, url: string) =>
  ({ extensionId: id, extensionName: "Fixture", roleName: "Mage", session, url });
const request = (page: "action" | "options", extensionId = id) => ({ extensionId, page, roleId: "role" });

it("opens the popup or options page of one running role after waking its worker", async () => {
  const f = await fixture();
  await f.sessions.openPage(request("action"));
  expect(f.wake).toHaveBeenCalledWith(origin);
  expect(f.pageWindows.openPopup).toHaveBeenCalledWith(target(f.session, `${origin}popup.html`), f.surface.window);
  const launcher = { name: "launcher" };
  await f.sessions.openPage(request("options"), launcher as never);
  expect(f.pageWindows.openPage).toHaveBeenCalledWith(target(f.session, `${origin}options.html`), launcher);
  expect(f.host.clickAction).not.toHaveBeenCalled();
});

it("sends a click to an extension without a popup and lets it answer", async () => {
  const f = await fixture();
  f.action.popupUrl = null;
  await f.sessions.openPage(request("action"));
  expect(f.pageWindows.allowAnswer).toHaveBeenCalledWith(target(f.session, origin), f.surface.window);
  expect(f.host.clickAction).toHaveBeenCalledWith(id, f.surface.contents);
  expect(f.pageWindows.openPopup).not.toHaveBeenCalled();
  const opener = {} as never;
  expect(f.openPage({ extension: { id } as never, opener, url: origin })).toBe(true);
  expect(f.pageWindows.request).toHaveBeenCalledWith(f.session, { extensionId: id, opener, url: origin });
});

it("lists only what a running role can open", async () => {
  const f = await fixture();
  expect(f.sessions.menu("role")).toEqual({
    extensions: [{ action: true, extensionId: id, name: "Fixture", options: true }], window: f.surface.window
  });
  f.action.enabled = false;
  f.extensions.current[0].manifest = {};
  expect(f.sessions.menu("role")?.extensions).toEqual([]);
  expect(f.sessions.menu("other")).toBeNull();
});

it("rejects missing pages and roles that stopped, and closes pages with the surface", async () => {
  const f = await fixture();
  await expect(f.sessions.openPage(request("options", "b".repeat(32)))).rejects.toMatchObject({ code: "EXTENSIONS_PAGE_UNAVAILABLE" });
  f.action.enabled = false;
  await expect(f.sessions.openPage(request("action"))).rejects.toMatchObject({ code: "EXTENSIONS_PAGE_UNAVAILABLE" });
  await expect(f.sessions.openPage({ ...request("action"), roleId: "other" })).rejects.toMatchObject({ code: "EXTENSIONS_ROLE_NOT_RUNNING" });
  const next = { contents: f.surface.contents, window: { name: "next" } };
  f.sessions.reparentSurface(f.handle, f.surface, next);
  expect(f.pageWindows.reparent).toHaveBeenCalledWith(f.session, f.surface.window, next.window);
  f.wake.mockImplementationOnce(async () => f.sessions.retireSurface(f.handle, next, false));
  await expect(f.sessions.openPage(request("options"))).rejects.toMatchObject({ code: "EXTENSIONS_ROLE_NOT_RUNNING" });
  expect(f.pageWindows.closeSession).toHaveBeenCalledWith(f.session);
  expect(f.pageWindows.openPage).not.toHaveBeenCalled();
});
