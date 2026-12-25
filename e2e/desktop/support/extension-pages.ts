import { $, browser, expect } from "@wdio/globals";
import type {} from "@wdio/electron-service";
import { join } from "node:path";

import { electronDesktopE2eProbe } from "./electron-driver";
import { withRolePageTarget } from "./electron-role-surface";
import { pressKeyInFocusedWindow } from "./native-focused-window-key";
import { runtimeTabShellErrors } from "./native-runtime-tabs";
import { rendererCall } from "./renderer-bridge";
import { waitForRoute } from "./ui";
import { actOnVisibleNativeMenu } from "./visible-native-menu";

// AdBlock draws this heading only after its service worker answered the page.
const OPTIONS_TEXT = "General Options";

interface ExtensionPagesInput {
  readonly extensionId: string;
  readonly mainWindowHandle: string;
  readonly roleId: string;
  readonly roleName: string;
  readonly roleUrl: string;
}

type Puppeteer = Awaited<ReturnType<WebdriverIO.Browser["getPuppeteer"]>>;
type Target = ReturnType<Puppeteer["targets"]>[number];

/**
 * ChromeDriver leaves extension pages out of its window handles, so these are
 * read through the DevTools connection that WebdriverIO already owns.
 */
function extensionPages(puppeteer: Puppeteer, extensionId: string): Target[] {
  return puppeteer.targets().filter((target) =>
    target.type() !== "service_worker" && target.url().startsWith(`chrome-extension://${extensionId}/`));
}

function readWindows() {
  return browser.electron.execute((electron) =>
    electron.BrowserWindow.getAllWindows().map((window) => ({
      bounds: window.getContentBounds(), title: window.getTitle(), visible: window.isVisible()
    })));
}

/** Runs one action that opens a page, and returns that page once it is drawn. */
async function openedPage(input: Readonly<{
  action: () => Promise<void>;
  extensionId: string;
  puppeteer: Puppeteer;
  screenshot: string;
  /** Words the page writes itself once its own data has arrived. */
  text: string;
  title: string;
}>) {
  const { extensionId, puppeteer, text, title } = input;
  const known = new Set(extensionPages(puppeteer, extensionId));
  await input.action();
  let target: Target | undefined;
  await browser.waitUntil(async () => {
    target = extensionPages(puppeteer, extensionId).find((candidate) => !known.has(candidate));
    return target !== undefined;
  }, { timeout: 30_000, timeoutMsg: "The extension page did not open" });
  const page = await target!.asPage();
  await browser.waitUntil(() => page.evaluate((expected) =>
    document.visibilityState === "visible" && document.body.innerText.includes(expected), text), {
    timeout: 20_000, timeoutMsg: `The extension page never showed "${text}"`
  });
  // The page belongs to its own visible window that names the extension and the Role.
  let windows: Awaited<ReturnType<typeof readWindows>> = [];
  const shown = () => windows.filter((window) => window.visible && window.title === title);
  try {
    await browser.waitUntil(async () => {
      windows = await readWindows();
      return shown().length === 1;
    }, { timeout: 20_000 });
  } catch (error) {
    throw new Error(`The page has no visible window titled "${title}": ${JSON.stringify(windows)}`, {
      cause: error
    });
  }
  await page.screenshot({
    path: join(process.env.RION_STUDIO_E2E_ARTIFACT_DIR!, "screenshots", `${input.screenshot}.png`) as `${string}.png`
  });
  return {
    bounds: shown()[0]!.bounds,
    closed: () => browser.waitUntil(async () => !puppeteer.targets().includes(target!), {
      timeout: 10_000, timeoutMsg: "The extension page did not close"
    }),
    path: new URL(page.url()).pathname
  };
}

/** Quick Open and full screen belong to a game window; an extension page has neither. */
async function waitForGameWindowMenuItems(enabled: boolean): Promise<void> {
  await browser.waitUntil(async () => browser.electron.execute((electron, expected) => {
    const menu = electron.Menu.getApplicationMenu();
    return ["rion-game-window-quick-open", "rion-game-window-fullscreen"]
      .flatMap((id) => menu?.getMenuItemById(id) ?? [])
      .every((item) => item.enabled === expected);
  }, enabled), {
    timeout: 10_000, timeoutMsg: `The game window menu items did not become ${enabled ? "enabled" : "disabled"}`
  });
}

/** Chooses the View menu's zoom items while the page has the focus. */
async function verifyPageMenuCommands(input: Readonly<{
  platform: "macos" | "windows"; processId: number; title: string;
}>): Promise<void> {
  const { title, ...menu } = input;
  const errors = await runtimeTabShellErrors();
  const zoom = () => browser.electron.execute((electron, expected) =>
    electron.BrowserWindow.getAllWindows().find((window) => window.getTitle() === expected)
      ?.webContents.getZoomLevel(), title);
  await waitForGameWindowMenuItems(false);
  // Windows hides this window's menu bar; focused tests cover its commands.
  if (menu.platform === "windows") return;
  for (const [label, level] of [["Zoom In", 0.5], ["Actual Size", 0]] as const) {
    await actOnVisibleNativeMenu({ ...menu, label, siblingLabel: "Zoom Out" });
    await browser.waitUntil(async () => await zoom() === level, {
      timeout: 10_000, timeoutMsg: `${label} did not reach the extension page`
    });
  }
  expect(await runtimeTabShellErrors()).toEqual(errors);
}

/**
 * Opens a running Role's extension popup and options page from the Extensions
 * editor, then its options page again from the menu inside the game page.
 */
export async function verifyExtensionPages(input: ExtensionPagesInput): Promise<void> {
  const { extensionId, mainWindowHandle, roleId, roleUrl } = input;
  const { platform, processId } = await electronDesktopE2eProbe();
  const puppeteer = await browser.getPuppeteer();
  const installed = (await rendererCall("extensions", { type: "snapshot" })).snapshot.installed
    .find((candidate) => candidate.id === extensionId);
  if (!installed) throw new Error("The extension is not installed");
  expect(installed.pages).toEqual({ action: true, options: true });
  const shared = { extensionId, puppeteer, title: `${installed.name} — ${input.roleName}` };
  const closeWith = async (
    key: "closeWindow" | "escape",
    page: Awaited<ReturnType<typeof openedPage>>
  ): Promise<void> => {
    await pressKeyInFocusedWindow({ key, platform, processId, title: shared.title });
    await page.closed();
  };

  await $(".app-main-sidebar").$("button*=Extensions").click();
  await waitForRoute("/extensions");
  await $("button=Manage").click();
  await waitForRoute(`/extensions/${extensionId}/edit`);
  const row = await $(`[data-extension-page-role='${roleId}']`);
  await row.waitForDisplayed({ timeout: 10_000 });

  const popup = await openedPage({
    ...shared, action: () => row.$("button*=Open").click(), screenshot: "extension-popup",
    // The popup names the site of its active tab, which is the Role's game page.
    text: new URL(roleUrl).hostname
  });
  console.info("Extension popup", JSON.stringify({ bounds: popup.bounds, path: popup.path }));
  expect(popup.bounds.width).toBeGreaterThan(25);
  expect(popup.bounds.width).toBeLessThanOrEqual(800);
  expect(popup.bounds.height).toBeGreaterThan(25);
  expect(popup.bounds.height).toBeLessThanOrEqual(600);
  await closeWith("escape", popup);

  const options = await openedPage({
    ...shared, action: () => row.$("button*=Settings").click(), screenshot: "extension-options",
    text: OPTIONS_TEXT
  });
  console.info("Extension options page", JSON.stringify({ bounds: options.bounds, path: options.path }));
  expect(options.path).not.toBe(popup.path);
  await verifyPageMenuCommands({ platform, processId, title: shared.title });
  await closeWith("closeWindow", options);
  await waitForGameWindowMenuItems(true);

  const chooseInGame = async (cancel: boolean): Promise<void> => {
    await withRolePageTarget(roleUrl, mainWindowHandle, async () => {
      const overlay = await $("[id^='rion-studio-macro-overlay-']");
      await overlay.waitForExist({ timeout: 10_000 });
      // The menu shows while the pointer is over the button; a click opens Macros.
      await overlay.shadow$(".trigger").moveTo();
      const item = await overlay.shadow$(".extension-item");
      await item.waitForDisplayed({ timeout: 10_000 });
      await item.click();
    });
    await actOnVisibleNativeMenu({
      cancel, label: "Settings", platform, processId, siblingLabel: installed.name
    });
  };
  const before = extensionPages(puppeteer, extensionId);
  await chooseInGame(true);
  // Only a chosen item opens a page; dismissing the menu opens none.
  expect(extensionPages(puppeteer, extensionId)).toHaveLength(before.length);
  const fromGame = await openedPage({
    ...shared, action: () => chooseInGame(false), screenshot: "extension-options-from-game",
    text: OPTIONS_TEXT
  });
  expect(fromGame.path).toBe(options.path);
  await closeWith("closeWindow", fromGame);
}
