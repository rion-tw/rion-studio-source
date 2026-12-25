import { prepareNativeFailureSampler, registerNativeFailureSampler, capturePreparedNativeFailureSample } from "./support/native-failure-sample";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { browser } from "@wdio/globals";
import type {} from "@wdio/electron-service";

import { desktopE2eSpecForPhase } from "./phaseSpecs";
import { requestElectronDesktopE2eClose, electronDesktopE2eProbe } from "./support/electron-driver";
import { refuseElectronReleaseIndexDownload } from "./support/electron-release-index";
import { electronLauncherWindowHandle } from "./support/window-target";
import { focusWindowsLauncherForVisibleLaunch } from "./support/windows-launcher-foreground";
import { prepareMacosNativeFocus } from "./support/compiled-macos-native-focus";
import { prepareMacosLauncherActivation } from "./support/compiled-macos-launcher-activation";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required by the Electron desktop E2E config`);
  return value;
}

const artifactDir = required("RION_STUDIO_E2E_ARTIFACT_DIR");
const entryPoint = required("RION_STUDIO_E2E_APP_BINARY");
const phase = required("RION_STUDIO_E2E_PHASE");
const packaged = process.env.RION_STUDIO_E2E_PACKAGED === "1";
required("RION_STUDIO_E2E_RUNTIME_TARGET");
required("RION_STUDIO_E2E_SESSION_TOKEN");
const userDataDir = packaged
  ? required("RION_STUDIO_E2E_CHROMIUM_USER_DATA_DIR")
  : required("RION_STUDIO_USER_DATA_DIR");
await mkdir(resolve(artifactDir, "screenshots"), { recursive: true });
refuseElectronReleaseIndexDownload();

const electronApplication = packaged
  ? {
      appArgs: [
        `--user-data-dir=${userDataDir}`,
        "--enable-logging=stderr"
      ],
      appBinaryPath: entryPoint
    }
  : process.platform === "darwin"
    ? {
        appArgs: [
          `--app=${entryPoint}`,
          `--user-data-dir=${userDataDir}`
        ],
        appBinaryPath: required("RION_STUDIO_E2E_ELECTRON_EXEC_PATH")
      }
  : process.env.RION_STUDIO_E2E_ECS_PROTOTYPE === "1"
    ? {
      appArgs: [`--app=${entryPoint}`, `--user-data-dir=${userDataDir}`],
      appBinaryPath: required("RION_STUDIO_E2E_ELECTRON_EXEC_PATH")
    }
  : {
      appArgs: [`--user-data-dir=${userDataDir}`],
      appEntryPoint: entryPoint
    };

let launcherPrepared = false;
let preparedLauncherHandle: string | undefined;

export const config = {
  runner: "local",
  specs: [resolve(desktopE2eSpecForPhase(phase))],
  maxInstances: 1,
  capabilities: [{
    browserName: "electron",
    // Every product-ready boundary below is fenced by an exact renderer/Core
    // event. Do not let ChromeDriver block a window switch on the document's
    // unrelated page-load strategy, especially while Windows is restoring a
    // hidden runtime host beside the launcher.
    pageLoadStrategy: process.platform === "win32" ? "none" : "normal",
    "wdio:electronServiceOptions": {
      ...electronApplication,
      captureMainProcessLogs: true,
      captureRendererLogs: true,
      rendererLogLevel: "debug"
    }
  }],
  services: [["electron", {
    captureMainProcessLogs: true,
    captureRendererLogs: true,
    rendererLogLevel: "debug"
  }]],
  framework: "mocha",
  reporters: [["spec", { addConsoleLogs: true }]],
  outputDir: resolve(artifactDir, "wdio"),
  logLevel: packaged ? "debug" : "info",
  bail: 1,
  // These journeys address the first match of a label the launcher may repeat,
  // for example in a toolbar and an empty state. WebdriverIO 10 rejects that by default.
  strictSelectors: false,
  connectionRetryCount: 0,
  connectionRetryTimeout: 70_000,
  waitforTimeout: 10_000,
  mochaOpts: {
    // Both initial-loading matrices plus the ready-content pixel matrix can
    // exceed 35 minutes when Windows ARM64 emulates x64 Electron. Per-action
    // deadlines remain bounded; this outer budget allows the native captures.
    timeout: (phase === "chromium-workspace-gap-dividers-seed" ? 60 : 8) * 60_000
  },
  beforeSession: async (): Promise<void> => {
    // Compile before any journey can capture an exact input/focus precondition.
    // Compiler startup does not consume a native action's delivery deadline.
    if (process.platform === "darwin") {
      await prepareMacosNativeFocus();
      await prepareMacosLauncherActivation();
    }
    if (packaged) return;
    // WDIO replays commands registered on this protocol stub onto the concrete
    // browser before the real session is returned to Runner.endSession().
    const overwriteStubCommand = browser.overwriteCommand as unknown as (
      name: string,
      command: (originalCommand: () => Promise<void>) => Promise<void>
    ) => void;
    overwriteStubCommand("deleteSession", async () => undefined);
  },
  before: async (
    _capabilities: unknown,
    _specs: string[],
    runnerBrowser: WebdriverIO.Browser
  ): Promise<void> => {
    await runnerBrowser.setTimeout({ script: 55_000 });
  },
  beforeSuite: async (): Promise<void> => {
    if (launcherPrepared) return;
    // WDIO awaits every service/config before hook before starting Mocha.
    // Service before hooks themselves run concurrently, so browser.electron
    // cannot be consumed from our before hook while the service creates it.
    const runnerBrowser = browser;
    const puppeteer = await runnerBrowser.getPuppeteer();
    const webDriverHandles = new Set(await runnerBrowser.getWindowHandles());
    const windows = puppeteer.targets()
      .filter((target) => target.type() === "page")
      .map((target) => ({
        handle: (target as typeof target & { _targetId: string })._targetId,
        url: target.url()
      }))
      .filter(({ handle }) => webDriverHandles.has(handle));
    const launcherHandle = electronLauncherWindowHandle(windows);
    preparedLauncherHandle = launcherHandle;
    await runnerBrowser.switchToWindow(launcherHandle);
    runnerBrowser.electron.windowHandle = launcherHandle;
    if (process.env.RION_STUDIO_E2E_NATIVE_CONSTRAINT_DIAGNOSTIC === "1") {
      const native = await runnerBrowser.electron.execute(() => ({
        processId: process.pid,
        nativeDiagnosticEnabled: process.env.RION_STUDIO_E2E_NATIVE_CONSTRAINT_DIAGNOSTIC === "1"
      }));
      const bridge = await electronDesktopE2eProbe();
      await writeFile(resolve(artifactDir, "appkit-constraint-launch-witness.json"), JSON.stringify({
        schemaVersion: 1, phase, ...native, bridgeProcessId: bridge.processId
      })+"\n");
      if (!Number.isSafeInteger(native.processId) || native.processId <= 1 ||
          native.processId !== bridge.processId || !native.nativeDiagnosticEnabled) {
        throw new Error("AppKit constraint diagnostics have no matching native process/flag witness");
      }
    }
    if (process.platform === "win32" && !packaged) {
      await focusWindowsLauncherForVisibleLaunch();
    }
    if (process.platform === "darwin" && !packaged) {
      try {
        registerNativeFailureSampler(await prepareNativeFailureSampler({
          platform: process.platform, processId: (await electronDesktopE2eProbe()).processId
        }));
        console.info("Native failure sample target prepared");
      } catch {
        console.info("Native failure sample preparation unavailable");
      }
    }
    launcherPrepared = true;
  },
  after: async (): Promise<void> => {
    if (packaged) return;
    if (process.env.RION_STUDIO_E2E_TERMINAL_NATIVE_QUIT === "1") return;
    // A failed journey may leave the driver in a remote store/Role document.
    // The authenticated shutdown bridge belongs to the original launcher.
    if (preparedLauncherHandle) await browser.switchToWindow(preparedLauncherHandle);
    await requestElectronDesktopE2eClose();
    // Electron has completed its authoritative final flush and now owns shutdown.
    // The protocol-stub override keeps Runner from sending DELETE to an exited app.
  },
  afterTest: async (
    test: { title: string },
    _context: unknown,
    result: { passed: boolean }
  ): Promise<void> => {
    if (result.passed ||
        process.env.RION_STUDIO_E2E_TERMINAL_NATIVE_QUIT === "1") return;
    const safeTitle = test.title.replaceAll(/[^a-z0-9]+/giu, "-").replaceAll(/^-|-$/gu, "");
    if (process.platform === "darwin") {
      console.info("Native failure sample:", await capturePreparedNativeFailureSample(
        resolve(artifactDir, "screenshots", `${safeTitle}.sample.txt`)
      ));
    }
    await browser.saveScreenshot(resolve(artifactDir, "screenshots", `${safeTitle}.png`));
  }
};
