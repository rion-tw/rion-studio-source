import { $, browser, expect } from "@wdio/globals";
import type {} from "@wdio/electron-service";

import {
  createCutoverGame,
  createCutoverRole,
  createCutoverRoleWorkspace,
  cutoverFixtureUrl,
  findCutoverRole,
  findCutoverWorkspace,
  openCutoverSection,
  openCutoverWorkspace,
  prepareWorkspaceCutover,
  requiredCutoverEnvironment,
  stopCutoverWindow,
  waitCutoverWorkspaceTab
} from "../support/chromium-workspace-cutover";
import { readVisibleElectronCanvasPoint } from "../support/electron-role-surface";
import { clickMacosVisibleRoleControl } from "../support/macos-appkit-ui";
import { rendererCall } from "../support/renderer-bridge";
import {
  clickEntityMenuAction,
  scrollLayoutControlIntoView,
  submitEditor,
  waitForRoute
} from "../support/ui";
import { focusWindowsRoleCanvas } from "../support/windows-role-canvas";

// [journey:CHROMIUM-MACOS-APPKIT-BACKGROUND-FRAME-RATE-102]
// [journey:CHROMIUM-WINDOWS-BACKGROUND-FRAME-RATE-102]

const LIMIT = 10;
const LIMIT_OPTION = `${LIMIT} frames per second`;
const LIMIT_SELECT = "button[role='combobox'][aria-label='Frame rate while unfocused']";
const FIXTURES = ["chromium-background-frame-rate-a", "chromium-background-frame-rate-b"] as const;
const ROLE_A = "Frame Rate A";
const ROLE_B = "Frame Rate B";
const WORKSPACE = "Frame Rate Workspace";

interface FrameSample {
  readonly focused: boolean;
  readonly rate: number;
}

/**
 * Counts the frames each game page draws over the same second. The pages are
 * read through Electron main, because selecting a WebDriver target can move
 * the keyboard focus that decides the rate.
 */
async function sampleFrames(urls: readonly string[]): Promise<FrameSample[]> {
  return browser.electron.execute(async (electron, expected) => Promise.all(expected.map((url) => {
    const pages = electron.webContents.getAllWebContents().filter((page) => page.getURL() === url);
    if (pages.length !== 1) throw new Error(`Expected one game page for ${url}`);
    return pages[0]!.executeJavaScript(`new Promise((resolve) => {
      const started = performance.now();
      let frames = 0;
      const finish = () => resolve({
        focused: document.hasFocus(), rate: frames * 1000 / (performance.now() - started)
      });
      const draw = () => {
        frames += 1;
        requestAnimationFrame(draw);
      };
      requestAnimationFrame(draw);
      setTimeout(finish, 1500);
    })`) as Promise<FrameSample>;
  })), urls);
}

async function chooseOption(trigger: string, option: string): Promise<void> {
  const select = await $(trigger);
  await select.waitForExist({ timeout: 10_000 });
  await scrollLayoutControlIntoView(select);
  await select.click();
  await $(`[role='option']=${option}`).click();
  await expect(select).toHaveText(option);
}

async function openInterfaceSettings(): Promise<void> {
  await openCutoverSection("Settings", "/settings");
  await $(".settings-mode-sidebar").$("button=Interface settings").click();
}

async function setLimit(option: string, expected: number): Promise<void> {
  await openInterfaceSettings();
  await chooseOption(LIMIT_SELECT, option);
  await browser.waitUntil(async () =>
    (await rendererCall("getGameBrowserSettings")).backgroundFrameRate === expected, {
    timeout: 10_000, timeoutMsg: "The background frame rate was not saved"
  });
  await $(".settings-mode-sidebar").$("button*=Back").click();
}

/** Opens the two-Role Workspace and returns what the person can do and see in it. */
async function openPages(context: Awaited<ReturnType<typeof prepareWorkspaceCutover>>) {
  const { mainWindowHandle, platform } = context;
  const workspace = await findCutoverWorkspace(WORKSPACE);
  const roles = [await findCutoverRole(ROLE_A), await findCutoverRole(ROLE_B)] as const;
  await openCutoverWorkspace(workspace);
  const tab = await waitCutoverWorkspaceTab(workspace,
    roles.map((role) => ({ roleId: role.id, state: "running" as const })));
  return {
    /** Clicks the game itself, so the page gets real keyboard focus. */
    play: async (index: 0 | 1): Promise<void> => {
      const { id: roleId, launchUrl } = roles[index];
      if (platform === "macos") {
        await clickMacosVisibleRoleControl(tab.windowId, roleId,
          await readVisibleElectronCanvasPoint(launchUrl, mainWindowHandle));
      } else {
        await focusWindowsRoleCanvas({
          fixtureId: FIXTURES[index], launchUrl, mainWindowHandle, roleId, windowId: tab.windowId
        });
      }
    },
    expectRates: async (
      focused: readonly [boolean, boolean],
      limited: readonly [boolean, boolean]
    ): Promise<void> => {
      const samples = await sampleFrames(roles.map((role) => role.launchUrl));
      console.info("Background frame rate sample", JSON.stringify({ focused, limited, samples }));
      expect(samples.map((sample) => sample.focused)).toEqual([...focused]);
      for (const [index, { rate }] of samples.entries()) {
        if (limited[index]) {
          expect(rate).toBeGreaterThan(LIMIT / 2);
          expect(rate).toBeLessThan(LIMIT * 1.3);
        } else {
          expect(rate).toBeGreaterThan(LIMIT * 2);
        }
      }
    },
    stop: () => stopCutoverWindow({ mainWindowHandle, platform, tab })
  };
}

describe("Background frame rate", () => {
  it("slows only the visible game page that is not being played", async () => {
    const context = await prepareWorkspaceCutover();
    const phase = requiredCutoverEnvironment("RION_STUDIO_E2E_PHASE");
    if (phase === "chromium-background-frame-rate-seed") {
      const game = await createCutoverGame("Frame Rate Game", cutoverFixtureUrl(FIXTURES[0]));
      const roleA = await createCutoverRole(game, ROLE_A, cutoverFixtureUrl(FIXTURES[0]));
      const roleB = await createCutoverRole(game, ROLE_B, cutoverFixtureUrl(FIXTURES[1]));
      await createCutoverRoleWorkspace(WORKSPACE, [roleA, roleB]);
      const pages = await openPages(context);
      // Off by default: both visible pages draw at the display's own rate.
      await pages.play(0);
      await pages.expectRates([true, false], [false, false]);
      await setLimit(LIMIT_OPTION, LIMIT);
      await pages.play(0);
      await pages.expectRates([true, false], [false, true]);
      await pages.play(1);
      await pages.expectRates([false, true], [true, false]);

      await openCutoverSection("Roles", "/roles");
      await clickEntityMenuAction(roleA.id, "Click for actions or drag to reorder", "Edit");
      await waitForRoute(`/roles/${roleA.id}/edit`);
      await chooseOption("#role-frame-rate", "Always full speed");
      await submitEditor("/roles");
      expect((await findCutoverRole(ROLE_A)).pageSettings?.fullFrameRate).toBe(true);
      await pages.play(1);
      await pages.expectRates([false, true], [false, false]);
      await pages.stop();
      return;
    }
    if (phase !== "chromium-background-frame-rate-restart") {
      throw new Error(`Unexpected background frame rate phase ${phase}`);
    }
    await openInterfaceSettings();
    await expect($(LIMIT_SELECT)).toHaveText(LIMIT_OPTION);
    await $(".settings-mode-sidebar").$("button*=Back").click();
    // Both choices apply to pages that this process opens for the first time.
    const pages = await openPages(context);
    await pages.play(1);
    await pages.expectRates([false, true], [false, false]);
    await pages.play(0);
    await pages.expectRates([true, false], [false, true]);
    // Turning it off reaches a page that is already slowed.
    await setLimit("Full speed", 0);
    await pages.play(0);
    await pages.expectRates([true, false], [false, false]);
    await pages.stop();
  });
});
