import { describe, expect, it, vi } from "vitest";

import { createChromiumRoleFontApiDispatcher } from
  "../src/electron/main/chromiumRoleFontApiDispatcher";
import type { RendererIdentity } from "../src/electron/main/rendererIdentity";

const IDENTITY = Object.freeze({
  generation: 1,
  id: "renderer-1",
  kind: "main"
}) as unknown as RendererIdentity;

describe("Chromium role browser-font API dispatcher", () => {
  it.each([
    "updateGameBrowserSettings",
    "installBrowserFont",
    "installGoogleFont",
    "removeBrowserFont",
    "applyPortableImport"
  ] as const)("refreshes every live role after successful %s", async (method) => {
    const invoke = vi.fn(async () => ({ committed: true, preferencesIncluded: true }));
    const refreshRoleFonts = vi.fn(async () => [{ status: "applied" }]);
    const subject = createChromiumRoleFontApiDispatcher(
      { invoke } as never,
      { refreshRoleFonts }
    );

    await expect(subject.invoke(IDENTITY, method, [] as never)).resolves.toEqual({
      committed: true, preferencesIncluded: true
    });
    expect(refreshRoleFonts).toHaveBeenCalledWith([]);
    expect(invoke.mock.invocationCallOrder[0]).toBeLessThan(
      refreshRoleFonts.mock.invocationCallOrder[0]!
    );
  });

  it("leaves live fonts alone after a settings patch, which cannot carry fonts", async () => {
    const refreshRoleFonts = vi.fn(async () => { throw new Error("font refresh rejected"); });
    const subject = createChromiumRoleFontApiDispatcher(
      { invoke: vi.fn(async () => ({ committed: true })) } as never,
      { refreshRoleFonts }
    );

    await expect(subject.invoke(
      IDENTITY, "patchGameBrowserSettings", [{ effects: { game: "reduced" } }] as never
    )).resolves.toEqual({ committed: true });
    expect(refreshRoleFonts).not.toHaveBeenCalled();
  });

  it("returns a committed import even when a live document rejects its fonts", async () => {
    const imported = { preferencesIncluded: true, roleCount: 2 };
    const failure = Object.assign(new Error("font refresh rejected"), { code: "ELECTRON_ROLE_FONT_PRELOAD_FAILED" });
    const reportImportRefreshFailure = vi.fn();
    const subject = createChromiumRoleFontApiDispatcher(
      { invoke: vi.fn(async () => imported) } as never,
      { refreshRoleFonts: vi.fn(async () => { throw failure; }), reportImportRefreshFailure }
    );

    await expect(subject.invoke(IDENTITY, "applyPortableImport", [{}] as never)).resolves.toBe(imported);
    expect(reportImportRefreshFailure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ code: "ELECTRON_ROLE_FONT_PRELOAD_FAILED", message: "font refresh rejected" })
    );
  });

  it("refreshes fonts only for a role save that changes the page settings", async () => {
    const saved = { id: "role-1" };
    const refreshRoleFonts = vi.fn(async () => { throw new Error("font refresh rejected"); });
    const reportImportRefreshFailure = vi.fn();
    const subject = createChromiumRoleFontApiDispatcher(
      { invoke: vi.fn(async () => saved) } as never,
      { refreshRoleFonts, reportImportRefreshFailure }
    );
    await subject.invoke(IDENTITY, "updateRole", ["role-1", { name: "Main" }]);
    expect(refreshRoleFonts).not.toHaveBeenCalled();
    await expect(subject.invoke(IDENTITY, "updateRole", [
      "role-1", { pageSettings: { originalFonts: true } }
    ])).resolves.toBe(saved);
    expect(refreshRoleFonts).toHaveBeenCalledExactlyOnceWith([]);
    expect(reportImportRefreshFailure).toHaveBeenCalledOnce();
  });

  it("does not refresh fonts for an import without preferences", async () => {
    const refreshRoleFonts = vi.fn(async () => undefined);
    const subject = createChromiumRoleFontApiDispatcher(
      { invoke: vi.fn(async () => ({ preferencesIncluded: false })) } as never,
      { refreshRoleFonts }
    );

    await subject.invoke(IDENTITY, "applyPortableImport", [{}] as never);
    expect(refreshRoleFonts).not.toHaveBeenCalled();
  });

  it("does not report success when a live document rejects the replacement payload", async () => {
    const invoke = vi.fn(async () => ({ installed: true }));
    const refreshRoleFonts = vi.fn(async () => {
      throw new Error("font refresh rejected");
    });
    const subject = createChromiumRoleFontApiDispatcher(
      { invoke } as never,
      { refreshRoleFonts }
    );

    await expect(subject.invoke(
      IDENTITY,
      "installBrowserFont",
      ["inter"]
    )).rejects.toThrow("font refresh rejected");
  });

  it.each([
    "ELECTRON_ROLE_FONT_DOCUMENT_SUPERSEDED",
    "ELECTRON_ROLE_FONT_SURFACE_RETIRED"
  ])("reports a committed mutation as saved when a role document ends with %s", async (code) => {
    const invoke = vi.fn(async () => ({ committed: true }));
    const refreshRoleFonts = vi.fn(async () => {
      throw Object.assign(new Error("document ended"), { code });
    });
    const subject = createChromiumRoleFontApiDispatcher(
      { invoke } as never,
      { refreshRoleFonts }
    );

    await expect(subject.invoke(IDENTITY, "updateGameBrowserSettings", [{}] as never))
      .resolves.toEqual({ committed: true });
  });

  it("does not refresh after a failed Core mutation or an unrelated API call", async () => {
    const refreshRoleFonts = vi.fn(async () => undefined);
    const failed = createChromiumRoleFontApiDispatcher({
      invoke: vi.fn(async () => Promise.reject(new Error("Core rejected")))
    } as never, { refreshRoleFonts });
    await expect(failed.invoke(
      IDENTITY,
      "removeBrowserFont",
      ["inter"]
    )).rejects.toThrow("Core rejected");

    const unrelated = createChromiumRoleFontApiDispatcher({
      invoke: vi.fn(async () => [])
    } as never, { refreshRoleFonts });
    await unrelated.invoke(IDENTITY, "listBrowserFontCatalog", []);
    expect(refreshRoleFonts).not.toHaveBeenCalled();
  });
});
