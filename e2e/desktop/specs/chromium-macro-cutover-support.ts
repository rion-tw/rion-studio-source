import { pressVisibleNativeApplicationQuit } from "../support/native-application-actions";
import { waitForElectronDesktopE2eTerminalNativeQuit } from "../support/electron-terminal-native-quit";
import { $, browser, expect } from "@wdio/globals";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import type {
  GameWindow,
  LaunchWorkspace,
  Macro,
  Role
} from "../../../src/shared/types";
import {
  electronDesktopE2eFocusMainWindow,
  electronDesktopE2eFullscreenToolbarRuntime,
  electronDesktopE2eGameWindowRuntime,
  electronDesktopE2eProbe,
  electronDesktopE2eRolePlaceholderRuntime,
  electronDesktopE2eRoleSessionRuntime
} from "../support/electron-driver";
import { runCompiledMacosSwift } from "../support/compiled-macos-swift";
import { fixtureCursor, fixtureRequest, waitFixtureEvent } from "../support/fixture";
import { activateMacosLauncherForVisibleControl } from "../support/macos-launcher-activation";
import { clickVisibleRuntimeTab } from "../support/native-runtime-tabs";
import { rendererCall } from "../support/renderer-bridge";
import {
  installRendererEventJournal,
  rendererEventCursor,
  waitForMacroProjection,
  waitForRoleProjection,
  waitForRuntimeProjection
} from "../support/renderer-events";
import {
  acceptLegalAndSkipFirstRun,
  ensureEnglishUi,
  waitForRoute
} from "../support/ui";

export type ChromiumMacroPlatform = "macos" | "windows";

export interface ChromiumMacroScenarioContext {
  readonly mainWindowHandle: string;
  readonly platform: ChromiumMacroPlatform;
}

export interface ChromiumRoleTab {
  readonly role: Role;
  readonly tabId: string;
  readonly windowId: string;
}

type DiagnosticResult = Readonly<
  { status: "fulfilled"; value: unknown } |
  { reason: string; status: "rejected" }
>;

function diagnosticResult(result: PromiseSettledResult<unknown>): DiagnosticResult {
  return result.status === "fulfilled"
    ? Object.freeze({ status: "fulfilled", value: result.value })
    : Object.freeze({
        reason: result.reason instanceof Error
          ? `${result.reason.name}: ${result.reason.message}`
          : String(result.reason),
        status: "rejected"
      });
}

async function chromiumRoleLaunchDiagnostic(
  roleId: string,
  windowId: string,
  projectionOutcome: string
): Promise<Readonly<Record<string, unknown>>> {
  const [embeddedRuntime, gameWindowRuntime, placeholderRuntime, roleSessionRuntime] =
    await Promise.allSettled([
      rendererCall("getEmbeddedRuntimeState"),
      electronDesktopE2eGameWindowRuntime(windowId),
      electronDesktopE2eRolePlaceholderRuntime(roleId),
      electronDesktopE2eRoleSessionRuntime(roleId)
    ]);
  return Object.freeze({
    embeddedRuntime: diagnosticResult(embeddedRuntime),
    gameWindowRuntime: diagnosticResult(gameWindowRuntime),
    placeholderRuntime: diagnosticResult(placeholderRuntime),
    projectionOutcome,
    roleSessionRuntime: diagnosticResult(roleSessionRuntime)
  });
}

export function requiredMacroEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required by the Chromium Macro cutover`);
  return value;
}

export function chromiumMacroPlatform(): ChromiumMacroPlatform {
  const target = requiredMacroEnvironment("RION_STUDIO_E2E_RUNTIME_TARGET");
  if (target === "chromium-v23-macos-appkit") return "macos";
  if (target === "chromium-v23-windows") return "windows";
  throw new Error(`Unsupported Chromium Macro runtime target ${target}`);
}

export function macroFixtureUrl(fixtureId: string, query = ""): string {
  const url = new URL(
    `/role/${fixtureId}`,
    requiredMacroEnvironment("RION_STUDIO_E2E_FIXTURE_ORIGIN")
  );
  if (query) url.search = query;
  return url.href;
}

export async function bootstrapChromiumMacroCutover(): Promise<
  ChromiumMacroScenarioContext
> {
  const probe = await electronDesktopE2eProbe();
  const platform = chromiumMacroPlatform();
  expect(probe.platform).toBe(platform);
  expect(probe.runtimeTarget).toBe(
    requiredMacroEnvironment("RION_STUDIO_E2E_RUNTIME_TARGET")
  );
  await ensureEnglishUi();
  await acceptLegalAndSkipFirstRun();
  await installRendererEventJournal();
  await fixtureRequest("/api/reset", {});
  return {
    mainWindowHandle: await browser.getWindowHandle(),
    platform
  };
}

export async function openChromiumSection(
  label: string,
  route: string
): Promise<void> {
  await electronDesktopE2eFocusMainWindow();
  const sidebar = await $(".app-main-sidebar");
  await sidebar.waitForDisplayed({ timeout: 20_000 });
  await sidebar.$(`button*=${label}`).click();
  await waitForRoute(route);
}

export async function pressChromiumVisibleControl(
  selector: string,
  expectedLabel?: string,
  interaction: "accessibility" | "physical" = "accessibility",
  expectedAccessibilityRole?: "AXButton" | "AXMenuItem"
): Promise<void> {
  const control = await $(selector);
  await control.waitForClickable({ timeout: 10_000 });
  if (chromiumMacroPlatform() !== "macos") {
    await control.click();
    return;
  }
  const accessibleLabel = [
    expectedLabel,
    await control.getAttribute("aria-label"),
    await control.getComputedLabel(),
    await control.getText()
  ].find((candidate) => candidate?.trim())?.trim();
  if (!accessibleLabel) {
    throw new Error("The visible Chromium Macro control has no accessible label");
  }
  await electronDesktopE2eFocusMainWindow();
  // Complete native activation before setting exact control focus. Activating
  // all windows afterward can promote the runtime and dismiss the dropdown.
  const probe = await electronDesktopE2eProbe();
  await activateMacosLauncherForVisibleControl({ platform: "macos", processId: probe.processId });
  const focused = await browser.execute((target) => {
    target.focus({ preventScroll: true });
    return document.activeElement === target;
  }, control);
  if (!focused) {
    throw new Error("The visible Chromium Macro control rejected exact focus");
  }
  const clickReceiptKey = "rionMacroPhysicalClickReceipt";
  if (interaction === "physical") {
    await browser.execute((target, key) => {
      const root = document.documentElement;
      root.removeAttribute(key);
      document.addEventListener("click", (event) => {
        root.setAttribute(key, JSON.stringify({
          expectedTarget: event.composedPath().includes(target),
          trusted: event.isTrusted,
          button: event.button,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          shiftKey: event.shiftKey,
          altKey: event.altKey
        }));
      }, { capture: true, once: true });
    }, control, clickReceiptKey);
  }
  await runCompiledMacosSwift("macos-focused-control",
    [String(probe.processId), accessibleLabel, interaction, expectedAccessibilityRole ?? ""], 30_000);
  if (interaction === "physical") {
    await browser.waitUntil(() => browser.execute((key) =>
      document.documentElement.hasAttribute(key), clickReceiptKey), {
      timeout: 10_000, timeoutMsg: "The single physical click produced no renderer event receipt"
    });
    const receipt = await browser.execute((key) => {
      const root = document.documentElement;
      const value = root.getAttribute(key);
      root.removeAttribute(key);
      return value === null ? null : JSON.parse(value) as Record<string, unknown>;
    }, clickReceiptKey);
    await writeChromiumMacroEvidence("chromium-macro-physical-click.json", {
      selector, expectedLabel: accessibleLabel, receipt
    });
    expect(receipt).toEqual({
      expectedTarget: true, trusted: true, button: 0,
      metaKey: false, ctrlKey: false, shiftKey: false, altKey: false
    });
  }
}

export async function createChromiumMacroWindow(
  id: string,
  name: string
): Promise<GameWindow> {
  const topology = await rendererCall("getDisplayTopology");
  const display = topology.displays.find((candidate) => candidate.isPrimary)
    ?? topology.displays[0];
  if (!display) throw new Error("Chromium Macro E2E requires one physical display");
  const work = display.workArea;
  return rendererCall("createGameWindow", {
    id,
    name,
    placement: {
      normalBounds: {
        height: Math.max(440, Math.min(620, work.height - 120)),
        width: Math.max(680, Math.min(960, work.width - 120)),
        x: work.x + 40,
        y: work.y + 50
      },
      presentation: "normal",
      savedWorkArea: work
    },
    targetDisplay: {
      id: display.id,
      fingerprint: {
        label: display.label,
        bounds: display.bounds,
        resolution: display.resolution,
        scaleFactor: display.scaleFactor,
        isPrimary: display.isPrimary,
        isInternal: display.isInternal
      }
    }
  });
}

export async function showChromiumMacroWindow(window: GameWindow): Promise<void> {
  const expectedTabIds = window.tabs.map((tab) => tab.id);
  const expectedActiveTabId = window.activeTabId ?? expectedTabIds.at(-1);
  const waitForExactRestore = async (): Promise<void> => {
    await browser.waitUntil(async () => {
      try {
        const [runtime, native] = await Promise.all([
          rendererCall("getEmbeddedRuntimeState"),
          electronDesktopE2eGameWindowRuntime(window.id)
        ]);
        const runtimeWindow = runtime.windows.find(
          (candidate) => candidate.windowId === window.id
        );
        const runtimeTabIds = runtime.tabs
          .filter((tab) => tab.windowId === window.id)
          .map((tab) => tab.id);
        const current = native.currentRuntime;
        const sameIds = (ids: readonly string[]) =>
          ids.length === expectedTabIds.length &&
          ids.every((id, index) => id === expectedTabIds[index]);
        return runtimeWindow?.visible === true && current?.visible === true &&
          runtimeWindow.activeTabId === expectedActiveTabId &&
          sameIds(runtimeTabIds) && sameIds(current.coreTabIds) &&
          sameIds(current.nativeTabIds);
      } catch {
        return false;
      }
    }, {
      timeout: 55_000,
      timeoutMsg: `Game Window ${window.id} did not complete its exact saved restore`
    });
  };
  await openChromiumSection("Windows", "/game-windows");
  if (window.tabs.length > 0) {
    await browser.waitUntil(async () => {
      const runtime = await rendererCall("getEmbeddedRuntimeState");
      return runtime.windows.some((candidate) => candidate.windowId === window.id)
        || runtime.savedWindows?.some((candidate) =>
          candidate.id === window.id && candidate.state !== "restoring"
        ) === true;
    }, {
      timeout: 10_000,
      timeoutMsg: `Game Window ${window.id} did not finish saved-state projection`
    });
  }
  const runtimeBeforeShow = await rendererCall("getEmbeddedRuntimeState");
  if (runtimeBeforeShow.windows.some((candidate) => candidate.windowId === window.id)) {
    await waitForExactRestore();
    return;
  }
  const show = await $(
    `[data-selection-id='${window.id}'] button[aria-label='Show']`
  );
  await show.waitForClickable({ timeout: 10_000 });
  await writeChromiumMacroEvidence("chromium-macro-window-show-before.json", {
    ariaDisabled: await show.getAttribute("aria-disabled"),
    disabled: await show.getAttribute("disabled"),
    enabled: await show.isEnabled(),
    runtime: runtimeBeforeShow,
    windowId: window.id
  });
  await pressChromiumVisibleControl(
    `[data-selection-id='${window.id}'] button[aria-label='Show']`,
    "Show",
    "physical",
    "AXButton"
  );
  try {
    await browser.waitUntil(async () => {
      const alert = await $("[role='alert']");
      if (await alert.isExisting() && await alert.isDisplayed()) {
        throw new Error(`Visible Game Window Show failed: ${await alert.getText()}`);
      }
      const runtime = await rendererCall("getEmbeddedRuntimeState");
      return runtime.windows.some((candidate) => candidate.windowId === window.id);
    }, {
      timeout: 20_000,
      timeoutMsg: `Game Window ${window.id} did not become visibly live`
    });
    await waitForExactRestore();
  } catch (error) {
    const runtimeAfterShow = await rendererCall("getEmbeddedRuntimeState");
    await writeChromiumMacroEvidence("chromium-macro-window-show-after.json", {
      ariaDisabled: await show.getAttribute("aria-disabled"),
      disabled: await show.getAttribute("disabled"),
      enabled: await show.isEnabled(),
      error: error instanceof Error ? error.message : String(error),
      runtime: runtimeAfterShow,
      windowId: window.id
    });
    throw error;
  }
}

export async function launchChromiumRoleVisible(
  role: Role,
  fixtureId: string,
  window: Readonly<Pick<GameWindow, "id"> & Partial<Pick<GameWindow, "name">>>,
  options?: Readonly<{
    /** Runs after remote readiness but before WebDriver re-enters the launcher. */
    beforeRendererInspection?: () => Promise<void>;
  }>
): Promise<ChromiumRoleTab> {
  await openChromiumSection("Home", "/dashboard");
  await $("[data-testid='quick-access-trigger']").click();
  const palette = await $("[data-testid='quick-access-palette'][open]");
  await palette.waitForDisplayed({ timeout: 10_000 });
  await palette.$("input[role='combobox']").setValue(role.name);
  await pressChromiumVisibleControl(
    `[data-testid='quick-access-destination-role-${role.id}']`
  );
  const destination = await $(
    `[data-testid='quick-access-destination-option-window-${window.id}']`
  );
  await destination.waitForClickable({ timeout: 10_000 });
  const fixtureAfter = await fixtureCursor();
  const projectionAfter = await rendererEventCursor();
  await pressChromiumVisibleControl(
    `[data-testid='quick-access-destination-option-window-${window.id}']`,
    undefined,
    "physical"
  );
  let projectionOutcome = "pending";
  const waitProjection = async (): Promise<void> => {
    try {
      await waitForRoleProjection({
        afterSequence: projectionAfter,
        roleId: role.id,
        state: "running"
      });
      projectionOutcome = "fulfilled";
    } catch (error) {
      projectionOutcome = error instanceof Error
        ? `rejected:${error.name}:${error.message}`
        : `rejected:${String(error)}`;
      throw error;
    }
  };
  try {
    const sessionReady = waitFixtureEvent({
      afterSequence: fixtureAfter,
      kind: "session",
      roleId: fixtureId
    });
    if (options?.beforeRendererInspection) {
      await sessionReady;
      await options.beforeRendererInspection();
      await waitProjection();
    } else {
      await Promise.all([sessionReady, waitProjection()]);
    }
  } catch (error) {
    const diagnostic = await chromiumRoleLaunchDiagnostic(
      role.id,
      window.id,
      projectionOutcome
    );
    throw new Error(
      `Visible Chromium Role launch failed: cause=${JSON.stringify(
        error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      )}; diagnostic=${JSON.stringify(diagnostic)}`,
      { cause: error }
    );
  }
  const runtime = await waitForRuntimeProjection({
    afterSequence: projectionAfter,
    sourceId: role.id
  });
  const tab = runtime.tabs.find((candidate) => candidate.sourceId === role.id);
  if (!tab) throw new Error(`Chromium Role ${role.id} has no exact runtime tab`);
  return { role, tabId: tab.id, windowId: tab.windowId };
}

export async function launchChromiumWorkspaceVisible(
  workspace: LaunchWorkspace,
  fixtureIds: readonly string[],
  window: GameWindow
): Promise<Readonly<{ tabId: string; windowId: string }>> {
  await openChromiumSection("Home", "/dashboard");
  await $("[data-testid='quick-access-trigger']").click();
  const palette = await $("[data-testid='quick-access-palette'][open]");
  await palette.waitForDisplayed({ timeout: 10_000 });
  await palette.$("input[role='combobox']").setValue(workspace.name);
  await $(`#quick-access-option-workspace-${workspace.id}`).waitForDisplayed({
    timeout: 10_000
  });
  await pressChromiumVisibleControl(
    `[data-testid='quick-access-destination-workspace-${workspace.id}']`
  );
  const destination = await $(
    `[data-testid='quick-access-destination-option-window-${window.id}']`
  );
  await destination.waitForClickable({ timeout: 10_000 });
  const fixtureAfter = await fixtureCursor();
  const projectionAfter = await rendererEventCursor();
  await pressChromiumVisibleControl(
    `[data-testid='quick-access-destination-option-window-${window.id}']`,
    undefined,
    "physical"
  );
  const sessions = fixtureIds.map((roleId) => waitFixtureEvent({
    afterSequence: fixtureAfter,
    kind: "session",
    roleId
  }));
  const [runtime] = await Promise.all([
    waitForRuntimeProjection({ afterSequence: projectionAfter, sourceId: workspace.id }),
    ...sessions
  ]);
  const tab = runtime.tabs.find((candidate) => candidate.sourceId === workspace.id);
  if (!tab) throw new Error(`Chromium Workspace ${workspace.id} has no runtime tab`);
  return { tabId: tab.id, windowId: tab.windowId };
}

export async function activateChromiumRoleVisible(
  context: ChromiumMacroScenarioContext,
  tab: ChromiumRoleTab
): Promise<void> {
  await clickVisibleRuntimeTab({
    mainWindowHandle: context.mainWindowHandle,
    platform: context.platform,
    tabId: tab.tabId,
    tabName: tab.role.name
  });
  await browser.waitUntil(async () => {
    const runtime = await rendererCall("getEmbeddedRuntimeState");
    if (runtime.windows.find((window) => window.windowId === tab.windowId)
      ?.activeTabId !== tab.tabId) return false;
    const native = await electronDesktopE2eFullscreenToolbarRuntime(tab.windowId);
    return native.surfaces.some((surface) => surface.tabId === tab.tabId && surface.visible);
  }, {
    timeout: 20_000,
    timeoutMsg: `Visible Chromium Role tab ${tab.tabId} did not reach its native surface`
  });
}

export async function clickChromiumMacroStartVisible(macro: Macro): Promise<number> {
  await openChromiumSection("Macros", "/macros");
  const row = await $(`[data-selection-id='${macro.id}']`);
  await row.waitForDisplayed({ timeout: 10_000 });
  const cursor = await rendererEventCursor();
  const start = await row.$("button[aria-label='Start']");
  await start.waitForEnabled({ timeout: 20_000 });
  await start.click();
  return cursor;
}

export async function startChromiumMacroVisible(
  macro: Macro,
  roleIds: readonly string[]
): Promise<number> {
  const cursor = await clickChromiumMacroStartVisible(macro);
  await waitForMacroProjection({
    afterSequence: cursor,
    macroId: macro.id,
    roleIds: [...roleIds],
    state: "running"
  });
  return cursor;
}

export async function stopChromiumMacroVisible(
  macro: Macro,
  afterSequence: number
): Promise<void> {
  await openChromiumSection("Macros", "/macros");
  const row = await $(`[data-selection-id='${macro.id}']`);
  await row.waitForDisplayed({ timeout: 10_000 });
  const stop = await row.$("button[aria-label='Stop']");
  await stop.waitForEnabled({ timeout: 20_000 });
  await stop.click();
  await waitForMacroProjection({
    absent: true,
    afterSequence,
    macroId: macro.id
  });
}

export async function waitForChromiumMacroRoleReady(roleId: string): Promise<void> {
  await waitForRoleProjection({
    automationState: "ready",
    roleId,
    state: "running"
  });
}

export async function expectChromiumNativeRoleBinding(
  context: ChromiumMacroScenarioContext,
  tab: ChromiumRoleTab
): Promise<Readonly<{
  hostKind: "appkit-chromium" | "bundled-chromium";
  ownerGeneration: number;
  surfaceGeneration: number;
}>> {
  let roleRuntime: Awaited<ReturnType<
    typeof electronDesktopE2eRoleSessionRuntime
  >> | undefined;
  let windowRuntime: Awaited<ReturnType<
    typeof electronDesktopE2eGameWindowRuntime
  >> | undefined;
  await browser.waitUntil(async () => {
    try {
      [roleRuntime, windowRuntime] = await Promise.all([
        electronDesktopE2eRoleSessionRuntime(tab.role.id),
        electronDesktopE2eGameWindowRuntime(tab.windowId)
      ]);
      return roleRuntime.currentRuntime?.tabId === tab.tabId &&
        roleRuntime.currentRuntime.windowId === tab.windowId &&
        windowRuntime.currentRuntime !== null;
    } catch (error) {
      // The test harness can observe Core's next revision before Electron has
      // acknowledged the matching AppKit projection. Retry only that explicit
      // fence mismatch; the production transition remains event-bound.
      if (String(error).includes("stale Core/native Chromium fence")) return false;
      throw error;
    }
  }, {
    interval: 50,
    timeout: 10_000,
    timeoutMsg: `Chromium Role ${tab.role.id} did not reach an exact native projection fence`
  });
  if (!roleRuntime || !windowRuntime) {
    throw new Error("Exact Chromium native Role binding was not observed");
  }
  const role = roleRuntime.currentRuntime;
  const window = windowRuntime.currentRuntime;
  if (!role || !window) throw new Error("Exact Chromium native Role binding is absent");
  const hostKind = context.platform === "macos"
    ? "appkit-chromium"
    : "bundled-chromium";
  expect(role.hostKind).toBe(hostKind);
  expect(window.hostKind).toBe(hostKind);
  expect(role.tabId).toBe(tab.tabId);
  expect(role.windowId).toBe(tab.windowId);
  expect(role.appKitIdentity === null).toBe(context.platform === "windows");
  if (context.platform === "macos") {
    expect(role.appKitIdentity).toEqual(expect.objectContaining({
      logicalWindowId: tab.windowId,
      nativeGeneration: expect.any(Number)
    }));
    expect(window.appKitIdentity).not.toBeNull();
  }
  return {
    hostKind,
    ownerGeneration: role.ownerGeneration,
    surfaceGeneration: role.generation
  };
}

export async function writeChromiumMacroEvidence(
  name: string,
  evidence: unknown
): Promise<void> {
  await writeFile(
    resolve(requiredMacroEnvironment("RION_STUDIO_E2E_ARTIFACT_DIR"), name),
    `${JSON.stringify(evidence, null, 2)}\n`
  );
}

/** Invokes the exact foreground native application Quit accelerator/control. */
export async function quitChromiumApplicationVisible(
  context: ChromiumMacroScenarioContext
): Promise<void> {
  await browser.switchToWindow(context.mainWindowHandle);
  process.env.RION_STUDIO_E2E_TERMINAL_NATIVE_QUIT = "1";
  try {
    await pressVisibleNativeApplicationQuit();
  } catch (error) {
    delete process.env.RION_STUDIO_E2E_TERMINAL_NATIVE_QUIT;
    throw error;
  }
  await waitForElectronDesktopE2eTerminalNativeQuit();
}
