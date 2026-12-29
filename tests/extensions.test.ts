import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { chromeStoreExtensionId, chromeStoreUrl } from "../src/shared/extensions";
import { ChromiumExtensionSessions } from "../src/electron/main/chromiumExtensionSessions";
import { createExtensionApiDispatcher } from "../src/electron/main/extensionApiDispatcher";
import type { ChromiumRoleSessionHandle } from "../src/electron/main/chromiumRoleSessionRegistry";

const id = "a".repeat(32);
const compatibilityFixture = fileURLToPath(new URL(
  "./fixtures/extensions/compat-service-worker",
  import.meta.url
));
describe("Chrome store identity", () => {
  it("accepts only exact HTTPS store detail pages", () => {
    expect(chromeStoreExtensionId(`https://chromewebstore.google.com/detail/fixture/${id}?hl=ja`)).toBe(id);
    for (const url of [`http://chromewebstore.google.com/detail/${id}`, `https://chromewebstore.google.com.evil.test/detail/${id}`, `https://chromewebstore.google.com/search/${id}`, `https://user@chromewebstore.google.com/detail/${id}`, `https://chromewebstore.google.com/detail/${id}/extra`, "invalid"]) {
      expect(chromeStoreExtensionId(url)).toBeNull();
    }
  });
});

describe.each(["darwin", "win32"])("Extension session lifecycle (%s)", platform => {
  function fixture() {
    const native = Object.assign(new EventEmitter(), {
      current: [] as { id: string }[],
      getAllExtensions: vi.fn(() => native.current),
      loadExtension: vi.fn(async () => { native.current.push({ id }); return { id }; }),
      removeExtension: vi.fn((removedId: string) => {
        native.current = native.current.filter(e => e.id !== removedId);
        native.emit("extension-unloaded", {}, { id: removedId });
      })
    });
    let generation = 0;
    const core = { invoke: vi.fn(async (input: { command: { type: string } }) => ({
      snapshot: { revision: 1, roles: [], installed: [{ id, removed: false, requiredApiPermissions: [] as string[], directory: platform === "win32" ? "C:\\fixture" : "/fixture" }] },
      lease: input.command.type === "acquire" ? { roleId: "role", leaseId: `lease-${++generation}`, extensionIds: [id], status: "loading" } : null,
      prepared: null
    })) };
    const handle = { roleId: "role", chromiumUserDataDir: platform === "win32" ? "C:\\role" : "/role", session: { extensions: native } } as unknown as ChromiumRoleSessionHandle;
    const sessions = new ChromiumExtensionSessions(core as never);
    return { native, core, handle, sessions };
  }
  it("loads once per exact role owner and unloads before releasing Core", async () => {
    const { native, core, handle, sessions } = fixture();
    await Promise.all([sessions.prepare(handle), sessions.prepare(handle)]);
    expect(native.loadExtension).toHaveBeenCalledTimes(1);
    expect(native.loadExtension).toHaveBeenCalledWith(platform === "win32" ? "C:\\fixture" : "/fixture", { allowFileAccess: false });
    await sessions.release(handle);
    expect(native.current).toEqual([]);
    expect(core.invoke).toHaveBeenLastCalledWith({ type: "extensions", command: { type: "release", roleId: "role", leaseId: "lease-1" } });
    await sessions.prepare(handle);
    expect(native.loadExtension).toHaveBeenCalledTimes(2);
  });
  it("isolates one package load failure and records a degraded lease", async () => {
    const { native, core, handle, sessions } = fixture();
    native.loadExtension.mockRejectedValueOnce(new Error("failure"));
    await expect(sessions.prepare(handle)).resolves.toBeUndefined();
    expect(core.invoke).toHaveBeenLastCalledWith({ type: "extensions", command: { type: "complete", roleId: "role", leaseId: "lease-1",
      status: "degraded", outcomes: [{ extensionId: id, status: "degraded" }] } });
    await expect(sessions.prepare({ ...handle })).rejects.toThrow("EXTENSIONS_STALE_SESSION");
    await sessions.release(handle);
  });
  it("fences a load that finishes after release was requested", async () => {
    const { native, core, handle, sessions } = fixture();
    let resolve!: (value: { id: string }) => void;
    native.loadExtension.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    const ready = sessions.prepare(handle);
    const failure = expect(ready).rejects.toThrow("EXTENSIONS_SESSION_RELEASED");
    await Promise.resolve();
    const released = sessions.release(handle);
    resolve({ id });
    await failure;
    await released;
    expect(core.invoke.mock.calls.some(([input]) => "status" in input.command && input.command.status === "loaded")).toBe(false);
  });
  it("skips statically blocked native messaging without blocking the role", async () => {
    const { native, core, handle } = fixture();
    core.invoke.mockImplementation(async (input: { command: { type: string } }) => ({
      snapshot: { revision: 1, roles: [], installed: [{
        id, removed: false, directory: compatibilityFixture,
        permissions: ["nativeMessaging"], requiredApiPermissions: ["nativeMessaging"]
      }] },
      lease: input.command.type === "acquire"
        ? { roleId: "role", leaseId: "lease-blocked", extensionIds: [id], status: "loading" }
        : null,
      prepared: null
    }));
    const sessions = new ChromiumExtensionSessions(core as never);
    await expect(sessions.prepare(handle)).resolves.toBeUndefined();
    expect(native.loadExtension).not.toHaveBeenCalled();
    expect(core.invoke).toHaveBeenLastCalledWith({ type: "extensions", command: {
      type: "complete", roleId: "role", leaseId: "lease-blocked", status: "degraded",
      outcomes: [{ extensionId: id, status: "degraded" }]
    } });
  });
});

describe.each(["darwin", "win32"])("Per-package extension outcomes (%s)", platform => {
  const blocked = "b".repeat(32);
  const later = "c".repeat(32);
  function fixture(blockedPermissions: string[] = []) {
    const directory = (name: string) => platform === "win32" ? `C:\\${name}` : `/${name}`;
    const installed = [[id, "healthy"], [blocked, "blocked"], [later, "later"]].map(([packageId, name]) => ({
      id: packageId, removed: false, directory: directory(name),
      requiredApiPermissions: packageId === blocked ? blockedPermissions : []
    }));
    const native = Object.assign(new EventEmitter(), {
      current: [] as { id: string }[],
      getAllExtensions: vi.fn(() => native.current),
      loadExtension: vi.fn(async (path: string): Promise<{ id: string }> => {
        const loaded = { id: installed.find(record => record.directory === path)?.id ?? "" };
        native.current.push(loaded);
        return loaded;
      }),
      removeExtension: vi.fn((removedId: string) => {
        native.current = native.current.filter(e => e.id !== removedId);
        native.emit("extension-unloaded", {}, { id: removedId });
      })
    });
    const core = { invoke: vi.fn(async (input: { command: { type: string } }) => ({
      snapshot: { revision: 1, roles: [], installed },
      lease: input.command.type === "acquire"
        ? { roleId: "role", leaseId: "lease", extensionIds: [id, blocked, later], status: "loading", outcomes: [] }
        : null,
      prepared: null
    })) };
    const handle = { roleId: "role", chromiumUserDataDir: directory("role"), session: { extensions: native } };
    const sessions = new ChromiumExtensionSessions(core as never, { deadlineMs: 1 });
    return { native, core, handle: handle as unknown as ChromiumRoleSessionHandle, sessions };
  }
  const completion = (status: string, outcomes: { extensionId: string; status: string }[]) =>
    ({ type: "extensions", command: { type: "complete", roleId: "role", leaseId: "lease", status, outcomes } });

  it("keeps a healthy package loaded beside one that requires a fatal permission", async () => {
    const { native, core, handle, sessions } = fixture(["proxy"]);
    await expect(sessions.prepare(handle)).resolves.toBeUndefined();
    expect(native.loadExtension).toHaveBeenCalledTimes(2);
    expect(core.invoke).toHaveBeenLastCalledWith(completion("degraded", [
      { extensionId: id, status: "loaded" },
      { extensionId: blocked, status: "degraded" },
      { extensionId: later, status: "loaded" }
    ]));
  });

  it("charges an indeterminate load only to its own package", async () => {
    const { native, core, handle, sessions } = fixture();
    native.loadExtension.mockImplementationOnce(async () => {
      native.current.push({ id });
      return { id };
    }).mockImplementationOnce(() => new Promise(() => undefined));
    await expect(sessions.prepare(handle)).rejects.toThrow("EXTENSIONS_LOAD_INDETERMINATE");
    expect(native.loadExtension).toHaveBeenCalledTimes(2);
    expect(core.invoke).toHaveBeenLastCalledWith(completion("indeterminate", [
      { extensionId: id, status: "loaded" },
      { extensionId: blocked, status: "indeterminate" }
    ]));
  });

  it("charges a Role-scoped stop to every package without its own terminal", async () => {
    const { core, handle, sessions } = fixture();
    (handle.session as { extensions?: unknown }).extensions = undefined;
    await expect(sessions.prepare(handle)).rejects.toThrow("EXTENSIONS_SESSION_UNSUPPORTED");
    expect(core.invoke).toHaveBeenLastCalledWith(completion("failed", [
      { extensionId: id, status: "failed" },
      { extensionId: blocked, status: "failed" },
      { extensionId: later, status: "failed" }
    ]));
  });
});

describe("extension compatibility surface retirement", () => {
  function fixture(deferredAcquire = false) {
    const order: string[] = [];
    let destroyed = false;
    let resolveAcquire: (() => void) | null = null;
    const acquisition = deferredAcquire
      ? new Promise<void>((resolve) => { resolveAcquire = resolve; })
      : Promise.resolve();
    const native = Object.assign(new EventEmitter(), {
      getAllExtensions: vi.fn(() => []),
      removeExtension: vi.fn()
    });
    const roleSession = { extensions: native };
    const contents = {} as { readonly id: number; readonly session: object };
    Object.defineProperties(contents, {
      id: { get: () => {
        if (destroyed) throw new Error("Object has been destroyed");
        return 91;
      } },
      session: { get: () => {
        if (destroyed) throw new Error("Object has been destroyed");
        return roleSession;
      } }
    });
    const host = {
      addTab: vi.fn((tab: typeof contents) => {
        void tab.session;
        void tab.id;
        order.push("addTab");
      }),
      removeTab: vi.fn((tab: typeof contents) => {
        void tab.session;
        void tab.id;
        order.push("removeTab");
      }),
      moveTab: vi.fn()
    };
    const createCompatibilityHost = vi.fn(() => host as never);
    const logger = { extensionDiagnostic: vi.fn() };
    let lease = 0;
    const core = { invoke: vi.fn(async (input: { command: { type: string } }) => {
      if (input.command.type === "acquire") await acquisition;
      return {
        snapshot: { revision: 1, roles: [], installed: [] },
        lease: input.command.type === "acquire" ? {
          extensionIds: [], leaseId: `surface-lease-${++lease}`,
          roleId: "role", status: "loading"
        } : null,
        prepared: null
      };
    }) };
    const handle = {
      chromiumUserDataDir: "/role",
      roleId: "role",
      session: roleSession
    } as unknown as ChromiumRoleSessionHandle;
    const surface = { contents, window: {} };
    const sessions = new ChromiumExtensionSessions(core as never, {
      createCompatibilityHost,
      logger
    });
    return {
      closeContents() { order.push("close"); destroyed = true; },
      contents,
      createCompatibilityHost,
      handle,
      host,
      logger,
      order,
      resolveAcquire: () => resolveAcquire?.(),
      sessions,
      surface
    };
  }

  it("removes a registered tab before destruction and makes retirement idempotent", async () => {
    const value = fixture();
    await value.sessions.prepare(value.handle, value.surface);
    value.sessions.retireSurface(value.handle, value.surface, false);
    value.sessions.retireSurface(value.handle, value.surface, false);
    value.closeContents();
    await expect(value.sessions.release(value.handle)).resolves.toBeUndefined();
    expect(value.order).toEqual(["addTab", "removeTab", "close"]);
    expect(value.host.removeTab).toHaveBeenCalledOnce();
    expect(value.logger.extensionDiagnostic).not.toHaveBeenCalled();
  });

  it.each([false, true])("retires the current parent after moving a surface (prepare pending: %s)", async pending => {
    const value = fixture(pending);
    const next = { contents: value.contents, window: {} };
    const ready = value.sessions.prepare(value.handle, value.surface);
    if (!pending) await ready;
    value.sessions.reparentSurface(value.handle, value.surface, next);
    value.resolveAcquire();
    await ready;
    if (pending) {
      expect(value.host.addTab).toHaveBeenCalledExactlyOnceWith(value.contents, next.window);
      expect(value.host.moveTab).not.toHaveBeenCalled();
    } else {
      expect(value.host.moveTab).toHaveBeenCalledExactlyOnceWith(value.contents, value.surface.window, next.window);
    }
    value.sessions.retireSurface(value.handle, next, false);
    value.closeContents();
    await value.sessions.release(value.handle);
    expect(value.host.removeTab).toHaveBeenCalledOnce();
    expect(value.logger.extensionDiagnostic).not.toHaveBeenCalled();
  });

  it("rejects a stale move without changing the registered surface", async () => {
    const value = fixture();
    await value.sessions.prepare(value.handle, value.surface);
    value.sessions.reparentSurface(value.handle, { contents: value.contents, window: {} },
      { contents: value.contents, window: {} });
    expect(value.host.moveTab).not.toHaveBeenCalled();
    value.sessions.retireSurface(value.handle, value.surface, false);
    await value.sessions.release(value.handle);
    expect(value.host.removeTab).toHaveBeenCalledOnce();
  });

  it("fences compatibility registration when stop wins the prepare race", async () => {
    const value = fixture(true);
    const ready = value.sessions.prepare(value.handle, value.surface);
    value.sessions.retireSurface(value.handle, value.surface, false);
    value.resolveAcquire();
    await ready;
    value.closeContents();
    await value.sessions.release(value.handle);
    expect(value.createCompatibilityHost).not.toHaveBeenCalled();
    expect(value.host.addTab).not.toHaveBeenCalled();
    expect(value.host.removeTab).not.toHaveBeenCalled();
  });

  it("never reads a destroyed surface during session release", async () => {
    const value = fixture();
    await value.sessions.prepare(value.handle, value.surface);
    value.closeContents();
    await expect(value.sessions.release(value.handle)).resolves.toBeUndefined();
    expect(value.host.removeTab).not.toHaveBeenCalled();
    expect(value.logger.extensionDiagnostic).toHaveBeenCalledWith(
      "error",
      "extension_compatibility_tab_retire_failed",
      expect.any(String),
      expect.objectContaining({
        code: "ELECTRON_EXTENSION_COMPATIBILITY_TAB_RETIRE_FAILED",
        reason: "surface_retirement_missing"
      }),
      expect.any(Error),
      "ELECTRON_EXTENSION_COMPATIBILITY_TAB_RETIRE_FAILED"
    );
  });

  it("fences stale surface identity before removing the registered tab", async () => {
    const value = fixture();
    await value.sessions.prepare(value.handle, value.surface);
    value.sessions.retireSurface(value.handle, {
      contents: {},
      window: value.surface.window
    }, false);
    expect(value.host.removeTab).not.toHaveBeenCalled();
    expect(value.logger.extensionDiagnostic).toHaveBeenCalledWith(
      "error",
      "extension_compatibility_tab_retire_failed",
      expect.any(String),
      expect.objectContaining({ reason: "surface_identity_mismatch" }),
      expect.any(Error),
      "ELECTRON_EXTENSION_COMPATIBILITY_TAB_RETIRE_FAILED"
    );
    value.sessions.retireSurface(value.handle, value.surface, false);
    value.closeContents();
    await value.sessions.release(value.handle);
    expect(value.host.removeTab).toHaveBeenCalledOnce();
  });

  it("skips removeTab when destruction was already authoritative", async () => {
    const value = fixture();
    await value.sessions.prepare(value.handle, value.surface);
    value.closeContents();
    expect(() => value.sessions.retireSurface(value.handle, value.surface, true))
      .not.toThrow();
    await expect(value.sessions.release(value.handle)).resolves.toBeUndefined();
    expect(value.host.removeTab).not.toHaveBeenCalled();
    expect(value.logger.extensionDiagnostic).toHaveBeenCalledWith(
      "error",
      "extension_compatibility_tab_retire_failed",
      expect.any(String),
      expect.objectContaining({ reason: "surface_already_destroyed" }),
      expect.any(Error),
      "ELECTRON_EXTENSION_COMPATIBILITY_TAB_RETIRE_FAILED"
    );
  });

  it("does not block teardown when removeTab fails and disables that session host", async () => {
    const value = fixture();
    value.host.removeTab.mockImplementationOnce(() => {
      throw new Error("Object has been destroyed");
    });
    await value.sessions.prepare(value.handle, value.surface);
    expect(() => value.sessions.retireSurface(value.handle, value.surface, false))
      .not.toThrow();
    value.closeContents();
    await expect(value.sessions.release(value.handle)).resolves.toBeUndefined();

    const nextSurface = { contents: {}, window: {} };
    await value.sessions.prepare(value.handle, nextSurface);
    expect(value.createCompatibilityHost).toHaveBeenCalledTimes(1);
    value.sessions.retireSurface(value.handle, nextSurface, false);
    await value.sessions.release(value.handle);
    expect(value.logger.extensionDiagnostic).toHaveBeenCalledWith(
      "error",
      "extension_compatibility_tab_retire_failed",
      expect.any(String),
      expect.objectContaining({
        code: "ELECTRON_EXTENSION_COMPATIBILITY_TAB_RETIRE_FAILED",
        reason: "remove_tab_failed"
      }),
      expect.any(Error),
      "ELECTRON_EXTENSION_COMPATIBILITY_TAB_RETIRE_FAILED"
    );
  });
});

it("waits for the exact compatibility receipt and unloads a bootstrap timeout", async () => {
  const native = Object.assign(new EventEmitter(), {
    current: [] as { id: string }[],
    getAllExtensions: vi.fn(() => native.current),
    loadExtension: vi.fn(async () => { native.current.push({ id }); return { id }; }),
    removeExtension: vi.fn((removedId: string) => {
      native.current = native.current.filter(extension => extension.id !== removedId);
      native.emit("extension-unloaded", {}, { id: removedId });
    })
  });
  const core = { invoke: vi.fn(async (input: { command: { type: string } }) => ({
    snapshot: { revision: 1, roles: [], installed: [{
      id, removed: false, requiredApiPermissions: [], directory: compatibilityFixture, permissions: []
    }] },
    lease: input.command.type === "acquire"
      ? { roleId: "role", leaseId: "lease-timeout", extensionIds: [id], status: "loading" }
      : null,
    prepared: null
  })) };
  const host = { addTab: vi.fn(), removeTab: vi.fn(), moveTab: vi.fn() };
  const sessions = new ChromiumExtensionSessions(core as never, {
    createCompatibilityHost: () => host as never,
    deadlineMs: 1
  });
  const handle = {
    roleId: "role", chromiumUserDataDir: "/role", session: { extensions: native, serviceWorkers: new EventEmitter() }
  } as unknown as ChromiumRoleSessionHandle;
  await expect(sessions.prepare(handle, {
    contents: {}, window: {}
  })).resolves.toBeUndefined();
  expect(native.removeExtension).toHaveBeenCalledWith(id);
  expect(core.invoke).toHaveBeenLastCalledWith({ type: "extensions", command: {
    type: "complete", roleId: "role", leaseId: "lease-timeout", status: "degraded",
      outcomes: [{ extensionId: id, status: "degraded" }]
  } });
});

it("accepts a matching compatibility receipt after static rulesets are enabled", async () => {
  const workers = Object.assign(new EventEmitter(), {
    getWorkerFromVersionID: () => ({ scope: `chrome-extension://${id}/`, scriptURL: `chrome-extension://${id}/background.js` })
  });
  let ready!: (extensionId: string, record: {
    availableApis: string[];
    staticRulesetCount: number;
    staticRulesetStatus: "enabled";
    unavailableApis: string[];
  }, versionId: number) => void;
  const native = Object.assign(new EventEmitter(), {
    current: [] as { id: string }[],
    getAllExtensions: vi.fn(() => native.current),
    loadExtension: vi.fn(async () => {
      native.current.push({ id });
      queueMicrotask(() => {
        workers.emit("running-status-changed", { versionId: 1, runningStatus: "starting" });
        workers.emit("running-status-changed", { versionId: 1, runningStatus: "running" });
        ready(id, {
        availableApis: [
          "action", "alarms", "commands", "contextMenus", "notifications", "offscreen", "permissions",
          "storage.session", "tabs", "webNavigation"
        ], staticRulesetCount: 1,
        staticRulesetStatus: "enabled", unavailableApis: ["nativeMessaging"]
      }, 1);
      });
      return { id };
    }),
    removeExtension: vi.fn((removedId: string) => {
      native.current = native.current.filter(extension => extension.id !== removedId);
      native.emit("extension-unloaded", {}, { id: removedId });
    })
  });
  const core = { invoke: vi.fn(async (input: { command: { type: string } }) => ({
    snapshot: { revision: 1, roles: [], installed: [{
      id, removed: false, requiredApiPermissions: [], directory: compatibilityFixture, permissions: []
    }] },
    lease: input.command.type === "acquire"
      ? { roleId: "role", leaseId: "lease-ready", extensionIds: [id], status: "loading" }
      : null,
    prepared: null
  })) };
  const host = { addTab: vi.fn(), removeTab: vi.fn(), moveTab: vi.fn() };
  const sessions = new ChromiumExtensionSessions(core as never, {
    createCompatibilityHost: (_session, onReady) => {
      ready = onReady as typeof ready;
      return host as never;
    },
    deadlineMs: 100
  });
  const handle = {
    roleId: "role", chromiumUserDataDir: "/role", session: { extensions: native, serviceWorkers: workers }
  } as unknown as ChromiumRoleSessionHandle;
  const surface = { contents: {}, window: {} };
  await expect(sessions.prepare(handle, surface)).resolves.toBeUndefined();
  expect(core.invoke).toHaveBeenLastCalledWith({ type: "extensions", command: {
    type: "complete", roleId: "role", leaseId: "lease-ready", status: "loaded",
      outcomes: [{ extensionId: id, status: "loaded" }]
  } });
  sessions.retireSurface(handle, surface, false);
  await sessions.release(handle);
  expect(host.removeTab).toHaveBeenCalledWith(surface.contents);
  expect(native.current).toEqual([]);
});

it("keeps native lease commands out of the renderer bridge and fences store selection", async () => {
  const invoke = vi.fn();
  const openPage = vi.fn(async () => undefined);
  const importPackage = vi.fn(async () => null);
  const dispatcher = createExtensionApiDispatcher({ invoke } as never, { snapshot: () => ({ extensionId: id }) } as never, openPage, importPackage, { invoke } as never);
  await expect(dispatcher.invoke({} as never, "extensions", [{ type: "acquire", roleId: "role" } as never])).rejects.toThrow("EXTENSIONS_COMMAND_FORBIDDEN");
  await expect(dispatcher.invoke({} as never, "extensions", [{ type: "prepare", id: "b".repeat(32), operationId: "operation" }])).rejects.toThrow("EXTENSIONS_STORE_SELECTION_CHANGED");
  // A renderer may ask for an import, but only the native dialog names the file.
  await expect(dispatcher.invoke({} as never, "extensions", [{ type: "import", path: "/x.zip", operationId: "operation" } as never])).rejects.toThrow("EXTENSIONS_COMMAND_FORBIDDEN");
  await expect(dispatcher.invoke({} as never, "importExtension", [{ path: "/x.zip" } as never])).rejects.toThrow("EXTENSIONS_IMPORT_REQUEST_INVALID");
  await expect(dispatcher.invoke({} as never, "importExtension", ["operation"])).resolves.toBeNull();
  expect(importPackage).toHaveBeenCalledExactlyOnceWith("operation");
  for (const request of [undefined, { extensionId: "../a", page: "action", roleId: "role" }, { extensionId: id, page: "file", roleId: "role" }]) {
    await expect(dispatcher.invoke({} as never, "openExtensionPage", [request as never])).rejects.toThrow("EXTENSIONS_PAGE_REQUEST_INVALID");
  }
  expect(openPage).not.toHaveBeenCalled();
  await dispatcher.invoke({} as never, "openExtensionPage", [{ extensionId: id, page: "options", roleId: "role", url: "x" } as never]);
  expect(openPage).toHaveBeenCalledExactlyOnceWith({ extensionId: id, page: "options", roleId: "role" });
  expect(invoke).not.toHaveBeenCalled();
});

it.each([ ["zh-TW", "zh-TW"], ["zh-CN", "zh"], ["ja", "ja"], ["en", "en"] ] as const)("uses the extension category and app locale %s", (language, hl) => {
  expect(chromeStoreUrl(language)).toBe(`https://chromewebstore.google.com/category/extensions?hl=${hl}`);
  expect(chromeStoreUrl(language, `https://chromewebstore.google.com/detail/${id}?hl=old&source=app#details`))
    .toBe(`https://chromewebstore.google.com/detail/${id}?hl=${hl}&source=app#details`);
});
