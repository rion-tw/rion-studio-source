import { EventEmitter } from "node:events";

import { describe, expect, it, vi } from "vitest";

import { ChromeProfileImportAuthProbe } from
  "../src/electron/main/chromeProfileImportAuthProbe";
import type { ChromiumRoleSessionPort } from
  "../src/electron/main/chromiumRoleSessionRegistry";

const probe = Object.freeze({
  verificationUrl: "https://game.example.com/account",
  authenticatedPath: "/account",
  loginPath: "/login"
});

function harness() {
  const session = {} as ChromiumRoleSessionPort;
  const emitter = new EventEmitter();
  let url = "";
  let destroyed = false;
  const contents = {
    session,
    close: vi.fn(() => {
      destroyed = true;
      emitter.emit("destroyed");
    }),
    getURL: () => url,
    isDestroyed: () => destroyed,
    loadURL: vi.fn(async (next: string) => {
      url = next;
    }),
    on: (event: string, listener: (...arguments_: never[]) => void) =>
      emitter.on(event, listener as (...arguments_: unknown[]) => void),
    once: (event: string, listener: (...arguments_: never[]) => void) =>
      emitter.once(event, listener as (...arguments_: unknown[]) => void),
    removeListener: (event: string, listener: (...arguments_: never[]) => void) =>
      emitter.removeListener(event, listener as (...arguments_: unknown[]) => void),
    setWindowOpenHandler: vi.fn()
  };
  const auth = new ChromeProfileImportAuthProbe({
    create: () => ({ webContents: contents })
  });
  return { auth, emitter, session, setUrl: (next: string) => { url = next; } };
}

describe("Chrome Profile import authentication probe", () => {
  it("does not let a failed subframe decide the main document's sign-in state", async () => {
    const { auth, emitter, session } = harness();
    const result = auth.verify(session, probe);
    await Promise.resolve();
    emitter.emit("did-fail-load", {}, -27, "ERR_BLOCKED_BY_RESPONSE",
      "https://ads.example.net/frame", false);
    emitter.emit("did-finish-load");

    await expect(result).resolves.toBe("authenticated");
    expect(emitter.listenerCount("did-fail-load")).toBe(0);
  });

  it("reports a failed main document as indeterminate", async () => {
    const { auth, emitter, session } = harness();
    const result = auth.verify(session, probe);
    await Promise.resolve();
    emitter.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED",
      probe.verificationUrl, true);

    await expect(result).resolves.toBe("indeterminate");
    expect(emitter.listenerCount("did-fail-load")).toBe(0);
  });

  it("classifies the login redirect as signed out", async () => {
    const { auth, emitter, session, setUrl } = harness();
    const result = auth.verify(session, probe);
    await Promise.resolve();
    setUrl("https://game.example.com/login?next=%2Faccount");
    emitter.emit("did-finish-load");

    await expect(result).resolves.toBe("notAuthenticated");
  });
});
