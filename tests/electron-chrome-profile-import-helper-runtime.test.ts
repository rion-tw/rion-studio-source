import { existsSync, rmSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChromeProfileImportHelperProcessPort } from
  "../src/electron/main/chromeProfileImportHelperProcess";

const electron = vi.hoisted(() => ({
  app: { exit: vi.fn(), isReady: () => false, setPath: vi.fn(), whenReady: async () => undefined }
}));
const process = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("electron", () => ({ ...electron, session: {}, WebContentsView: class {} }));
vi.mock("../src/electron/main/electronCoreBootstrap", () => ({ electronPlatform: () => "darwin" }));
vi.mock("../src/electron/main/chromiumSecurityPolicy", () => ({
  installChromiumSessionSecurityPolicy: vi.fn()
}));
vi.mock("../src/electron/main/chromeProfileImportHelperProcess", () => ({
  runChromeProfileImportHelperProcess: process.run
}));

const { runInternalChromeProfileImportHelper } = await import(
  "../src/electron/main/electronChromeProfileImportHelperRuntime"
);

let userDataDir = "";
afterEach(() => { if (userDataDir) rmSync(userDataDir, { force: true, recursive: true }); });

describe("Chrome profile import helper runtime", () => {
  it("removes its private temporary userData before the process exits", async () => {
    let presentAtExit: boolean | null = null;
    electron.app.exit.mockImplementation(() => { presentAtExit = existsSync(userDataDir); });
    process.run.mockImplementation(async (port: ChromeProfileImportHelperProcessPort) => {
      userDataDir = electron.app.setPath.mock.calls[0]![1] as string;
      expect(existsSync(userDataDir)).toBe(true);
      port.exit(0);
    });

    await runInternalChromeProfileImportHelper();

    expect(electron.app.exit).toHaveBeenCalledExactlyOnceWith(0);
    expect(presentAtExit).toBe(false);
  });
});
