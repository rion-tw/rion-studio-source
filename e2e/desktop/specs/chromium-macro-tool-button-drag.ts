import { $, browser, expect } from "@wdio/globals";

import type { Role } from "../../../src/shared/types";
import {
  electronDesktopE2eFocusMainWindow,
  electronDesktopE2eFullscreenToolbarRuntime,
  electronDesktopE2eProbe,
  electronDesktopE2eRoleSessionRuntime
} from "../support/electron-driver";
import { withRolePageTarget } from "../support/electron-role-surface";
import { focusVisibleMacosAppKitRuntime } from "../support/native-application-actions";
import { rendererCall } from "../support/renderer-bridge";
import { waitForRoute } from "../support/ui";
import { focusWindowsRuntimeNativeWindow } from "../support/windows-runtime-foreground";

const OVERLAY_HOST_ID = "rion-studio-macro-overlay-v62";
const TOP_RIGHT = { xBasisPoints: 10_000, yBasisPoints: 0 };

interface ButtonGeometry {
  readonly center: Readonly<{ x: number; y: number }>;
  readonly viewport: Readonly<{ height: number; width: number }>;
  readonly visible: boolean;
}

/** Drags the in-game macro tools button, then returns it through visible Settings. */
export async function exerciseMacroToolButtonDrag(role: Role): Promise<void> {
  const mainWindowHandle = await browser.getWindowHandle();
  await showToolButton();
  expect(await toolButtonPosition()).toEqual(TOP_RIGHT);
  await focusGameWindow(role);

  await withRolePageTarget(role.launchUrl!, mainWindowHandle, async () => {
    await browser.waitUntil(async () => (await readButtonGeometry()).visible, {
      timeout: 10_000,
      timeoutMsg: "The Role page did not show the macro tools button"
    });
    const before = await readButtonGeometry();
    const target = {
      x: Math.round(before.viewport.width / 4),
      y: Math.round(before.viewport.height / 2)
    };
    await browser.action("pointer", { parameters: { pointerType: "mouse" } })
      .move({ origin: "viewport", x: Math.round(before.center.x), y: Math.round(before.center.y) })
      .down("left")
      .move({ duration: 200, origin: "viewport", ...target })
      .up("left")
      .perform();
    const after = await readButtonGeometry();
    expect(Math.abs(after.center.x - target.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(after.center.y - target.y)).toBeLessThanOrEqual(2);
  });

  await browser.waitUntil(async () => {
    const { xBasisPoints, yBasisPoints } = await toolButtonPosition();
    return xBasisPoints > 1_000 && xBasisPoints < 4_000 && yBasisPoints > 4_000 && yBasisPoints < 6_000;
  }, { timeout: 10_000, timeoutMsg: "The dragged macro tools button position was not saved" });

  // The role page saves the position without the main window, which reads it
  // again when the user returns to it.
  await electronDesktopE2eFocusMainWindow();
  await openInterfaceSettings();
  const reset = await $("button=Move to top right");
  await reset.waitForEnabled({ timeout: 10_000 });
  await reset.scrollIntoView({ block: "center" });
  await reset.click();
  await browser.waitUntil(async () => !(await reset.isEnabled()), {
    timeout: 10_000,
    timeoutMsg: "The macro tools button did not return to its default position"
  });
  expect(await toolButtonPosition()).toEqual(TOP_RIGHT);
  await leaveSettings();
}

/** The settings persistence phases share this user data and turn the button off. */
async function showToolButton(): Promise<void> {
  await openInterfaceSettings();
  const toggle = await $("button[role='switch'][aria-label='Show macro tools button']");
  await toggle.waitForEnabled({ timeout: 10_000 });
  if (await toggle.getAttribute("data-state") !== "checked") {
    await toggle.scrollIntoView({ block: "center" });
    await toggle.click();
  }
  await browser.waitUntil(async () =>
    await toggle.getAttribute("data-state") === "checked" && await toggle.isEnabled(), {
    timeout: 15_000,
    timeoutMsg: "The macro tools button setting did not finish saving"
  });
  await leaveSettings();
}

/**
 * Moves the native focus from the main window to the game window, as a user's
 * drag does. A WebDriver click marks the main page focused even while the game
 * window holds the native focus, and returning would then raise no focus event.
 */
async function focusGameWindow(role: Role): Promise<void> {
  const { platform, processId } = await electronDesktopE2eProbe();
  const windowId = (await electronDesktopE2eRoleSessionRuntime(role.id)).currentRuntime?.windowId;
  if (!windowId) throw new Error(`Role ${role.id} has no game window`);
  await electronDesktopE2eFocusMainWindow();
  if (platform === "macos") {
    await focusVisibleMacosAppKitRuntime({ processId, windowId });
  } else {
    const { nativeWindowHandle } = await electronDesktopE2eFullscreenToolbarRuntime(windowId);
    if (!nativeWindowHandle) throw new Error(`Game window ${windowId} has no native handle`);
    await focusWindowsRuntimeNativeWindow({ nativeWindowHandle, processId });
  }
  await browser.waitUntil(async () => !(await browser.execute(() => document.hasFocus())), {
    timeout: 10_000,
    timeoutMsg: "The game window did not take the focus from the main window"
  });
}

/** Settings returns to the page that opened it, here the Macro list. */
async function leaveSettings(): Promise<void> {
  await $("button=Back to app").click();
  await waitForRoute("/macros");
}

async function toolButtonPosition() {
  return (await rendererCall("getGameBrowserSettings")).macroToolButtonPosition;
}

async function openInterfaceSettings(): Promise<void> {
  await (await $(".app-main-sidebar")).$("button*=Settings").click();
  await waitForRoute("/settings");
  const section = await (await $(".settings-mode-sidebar")).$("button=Interface settings");
  await section.waitForClickable({ timeout: 10_000 });
  await section.click();
  await waitForRoute("/settings?section=interface");
}

async function readButtonGeometry(): Promise<ButtonGeometry> {
  const geometry = await browser.execute((hostId) => {
    const button = document.getElementById(hostId)?.shadowRoot?.querySelector(".trigger");
    if (!button) return null;
    const bounds = button.getBoundingClientRect();
    return {
      center: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
      viewport: { height: window.innerHeight, width: window.innerWidth },
      visible: bounds.width > 0 && bounds.height > 0
    };
  }, OVERLAY_HOST_ID) as ButtonGeometry | null;
  if (!geometry) throw new Error("The Role page shows no macro tools button");
  return geometry;
}
