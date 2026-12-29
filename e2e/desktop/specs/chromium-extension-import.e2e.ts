import { join } from "node:path";
import { $, browser, expect } from "@wdio/globals";

import { electronDesktopE2eProbe } from "../support/electron-driver";
import { withRolePageTarget } from "../support/electron-role-surface";
import { writeExtensionPackage } from "../support/extension-package-fixture";
import { compactExtensionsWindow } from "../support/extensions-layout";
import { selectMacosVisibleRuntimeTabMenuAction } from "../support/macos-appkit-ui";
import { selectVisibleNativeUploadFile } from "../support/native-file-upload";
import { closeVisibleRuntimeTab } from "../support/native-runtime-tabs";
import { rendererCall } from "../support/renderer-bridge";
import { acceptLegalAndSkipFirstRun, ensureEnglishUi, waitForRoute } from "../support/ui";

// [journey:CHROMIUM-MACOS-APPKIT-EXTENSION-IMPORT-103]
// [journey:CHROMIUM-WINDOWS-EXTENSION-IMPORT-103]
const NAME = "Imported fixture";
const packageFiles = (version: string): Record<string, string> => ({
  "manifest.json": JSON.stringify({
    manifest_version: 3, name: NAME, version, description: "Marks the page.",
    content_scripts: [{ matches: ["http://127.0.0.1/*"], js: ["mark.js"] }]
  }),
  "mark.js": `document.documentElement.dataset.rionImported = ${JSON.stringify(version)};`
});

async function chooseImportFile(path: string): Promise<void> {
  const { platform, processId } = await electronDesktopE2eProbe();
  // The native observer starts before the click, so the chooser cannot strand it.
  const [selection] = await Promise.all([
    selectVisibleNativeUploadFile({
      fixturePath: path, platform: platform === "macos" ? "macos" : "windows", processId
    }),
    $("button=Import from file").click()
  ]);
  try {
    await $("button=Confirm installation").waitForDisplayed({ timeout: 30_000 });
  } finally {
    await selection.cleanup();
  }
}

const installed = async () => (await rendererCall("extensions", { type: "snapshot" })).snapshot.installed;

describe("Extension import from a file", () => {
  it("installs a chosen ZIP, runs it in a Role and replaces it with a newer file", async () => {
    await ensureEnglishUi();
    await acceptLegalAndSkipFirstRun();
    await compactExtensionsWindow();
    const main = await browser.getWindowHandle();
    const { platform } = await electronDesktopE2eProbe();
    // The Role is a deterministic precondition; every extension action uses visible UI.
    const url = `${process.env.RION_STUDIO_E2E_FIXTURE_ORIGIN}/role/extension-import`;
    const games = await rendererCall("listGames");
    const role = await rendererCall("createRole", { gameId: games[0].id, name: "Import Role", launchUrl: url });
    const screenshot = (name: string) =>
      browser.saveScreenshot(join(process.env.RION_STUDIO_E2E_ARTIFACT_DIR!, "screenshots", `${name}.png`));
    const openExtensions = async () => {
      await $(".app-main-sidebar").$("button*=Extensions").click();
      await waitForRoute("/extensions");
    };
    const expectMarkedRole = async (version: string) => {
      await $(".app-main-sidebar").$("button*=Roles").click();
      await waitForRoute("/roles");
      await $(`[data-selection-id='${role.id}']`).moveTo();
      await $(`[data-selection-id='${role.id}']`).$("button[aria-label='Open']").click();
      await browser.switchToWindow(main);
      await browser.waitUntil(async () => (await rendererCall("listRoleStatuses")).some(status =>
        status.roleId === role.id && status.state === "running"), { timeout: 60_000 });
      const [extension] = await installed();
      const lease = (await rendererCall("extensions", { type: "snapshot" })).snapshot.roles
        .find(candidate => candidate.roleId === role.id);
      expect(lease?.outcomes).toEqual([{ extensionId: extension.id, status: "loaded" }]);
      expect(await withRolePageTarget(url, main, () =>
        browser.execute(() => document.documentElement.dataset.rionImported))).toBe(version);
      const tab = (await rendererCall("getEmbeddedRuntimeState")).tabs.find(candidate => candidate.sourceId === role.id);
      if (!tab) throw new Error("Import Role tab missing");
      if (platform === "macos") await selectMacosVisibleRuntimeTabMenuAction({
        action: "stop", tabId: tab.id, tabName: role.name, windowId: tab.windowId });
      else await closeVisibleRuntimeTab({
        mainWindowHandle: main, platform: "windows", tabId: tab.id, tabName: role.name, windowId: tab.windowId });
      await browser.switchToWindow(main);
      await browser.waitUntil(async () => !(await rendererCall("listRoleStatuses"))
        .some(status => status.roleId === role.id), { timeout: 30_000 });
    };

    await openExtensions();
    await screenshot("extension-import-empty");
    await chooseImportFile(await writeExtensionPackage(packageFiles("1.0")));
    await expect($("//*[contains(text(), 'the Chrome Web Store has not checked it')]")).toBeDisplayed();
    await screenshot("extension-import-confirm");
    await $("#app-editor-form").$("button=All roles").click();
    await $("button=Confirm installation").click();
    await waitForRoute("/extensions");
    await expect($(`h2=${NAME}`)).toBeDisplayed();
    await expect($("button=Check for updates")).not.toBeExisting();
    await screenshot("extension-import-installed");
    const [first] = await installed();
    expect(first).toEqual(expect.objectContaining({ applyToAllRoles: true, imported: true, version: "1.0" }));
    await expectMarkedRole("1.0");

    await openExtensions();
    const next = await writeExtensionPackage(packageFiles("1.1"));
    await chooseImportFile(next);
    await expect($("//*[contains(., 'Version 1.1 replaces the installed version 1.0') and not(*)]")).toBeDisplayed();
    await $("button=Cancel").click();
    await waitForRoute("/extensions");
    expect(await installed()).toEqual([first]);
    await chooseImportFile(next);
    await $("button=Confirm installation").click();
    await waitForRoute("/extensions");
    const replaced = await installed();
    expect(replaced).toHaveLength(1);
    expect(replaced[0]).toEqual(expect.objectContaining({ id: first.id, applyToAllRoles: true, version: "1.1" }));
    await expectMarkedRole("1.1");
  });
});
