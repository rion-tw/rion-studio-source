import { $, browser, expect } from "@wdio/globals";

import type { Role } from "../../../src/shared/types";
import { withRolePageTarget } from "../support/electron-role-surface";
import { rendererCall } from "../support/renderer-bridge";
import { waitForRoute } from "../support/ui";

const OVERLAY_HOST_ID = "rion-studio-macro-overlay-v62";
const TOP_RIGHT = { xBasisPoints: 10_000, yBasisPoints: 0 };

interface ButtonGeometry {
  readonly center: Readonly<{ x: number; y: number }>;
  readonly viewport: Readonly<{ height: number; width: number }>;
}

/** Drags the in-game macro tools button, then returns it through visible Settings. */
export async function exerciseMacroToolButtonDrag(role: Role): Promise<void> {
  const mainWindowHandle = await browser.getWindowHandle();
  expect(await toolButtonPosition()).toEqual(TOP_RIGHT);

  await withRolePageTarget(role.launchUrl!, mainWindowHandle, async () => {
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
  await $("button=Back to app").click();
  await waitForRoute("/dashboard");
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
      viewport: { height: window.innerHeight, width: window.innerWidth }
    };
  }, OVERLAY_HOST_ID) as ButtonGeometry | null;
  if (!geometry) throw new Error("The Role page shows no macro tools button");
  return geometry;
}
