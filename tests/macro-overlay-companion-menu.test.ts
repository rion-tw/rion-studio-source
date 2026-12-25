// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  installMacroOverlayTestLifecycle,
  installOverlay,
  type OverlayBinding
} from "./helpers/macroOverlayKeyboardHarness";

interface TimerView { id: string; roleId: string; durationSeconds: number; endsAt: string; elapsed: boolean }

const NOW = Date.parse("2026-12-25T08:00:00.000Z");
installMacroOverlayTestLifecycle();

beforeEach(() => {
  vi.useFakeTimers({
    now: NOW,
    toFake: ["Date", "setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"]
  });
});
afterEach(() => vi.useRealTimers());

function timer(id: string, seconds: number, elapsed = false): TimerView {
  return { id, roleId: "role", durationSeconds: 60, endsAt: new Date(NOW + seconds * 1000).toISOString(), elapsed };
}

async function install(timers: TimerView[] = [], cellEnlarged?: boolean) {
  const state = { language: "en", macros: [], statuses: [], timers, cellEnlarged, hasExtensionPages: false };
  const requests: Record<string, unknown>[] = [];
  const binding: OverlayBinding = async (request) => {
    const value = request as Record<string, unknown>;
    if (value.type !== "list" && value.type !== "game-input-context") requests.push(value);
    if (value.type === "timer-start") state.timers = [...state.timers, timer("new", Number(value.seconds))];
    if (value.type === "timer-clear") state.timers = state.timers.filter(({ id }) => id !== value.timerId);
    if (value.type === "toggle-cell") state.cellEnlarged = !state.cellEnlarged;
    return value.type === "screenshot" || value.type === "extension-menu" ? null : state;
  };
  const controller = installOverlay(binding);
  await vi.advanceTimersByTimeAsync(0);
  const host = [...document.querySelectorAll<HTMLElement>("*")]
    .find((element) => element.shadowRoot?.querySelector(".role-timers"));
  const root = host!.shadowRoot!;
  return {
    controller,
    requests,
    chips: () => [...root.querySelectorAll<HTMLElement>(".role-timer")].map((chip) => chip.textContent),
    click: async (selector: string) => {
      root.querySelector<HTMLElement>(selector)!.click();
      await vi.advanceTimersByTimeAsync(0);
    },
    root,
    state
  };
}

describe("in-game companion menu", () => {
  it("starts a countdown for the chosen minutes", async () => {
    const { chips, click, requests, root } = await install();
    const value = () => root.querySelector(".timer-menu-value")!.textContent;
    expect(value()).toBe("5 min");
    await click('[data-timer-step="1"]');
    expect(value()).toBe("10 min");
    for (let index = 0; index < 10; index += 1) await click('[data-timer-step="-1"]');
    expect(value()).toBe("1 min");
    expect(root.querySelector<HTMLButtonElement>('[data-timer-step="-1"]')!.disabled).toBe(true);
    expect(requests).toEqual([]);
    await click(".timer-start");
    expect(requests).toEqual([{ type: "timer-start", seconds: 60 }]);
    expect(chips()).toEqual(["1:00"]);
  });

  it("counts down on whole seconds and shows Core's end", async () => {
    const running = timer("a", 90);
    const { chips, controller } = await install([running, timer("b", 3_725)]);
    expect(chips()).toEqual(["1:30", "1:02:05"]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(chips()).toEqual(["1:29", "1:02:04"]);
    running.elapsed = true;
    await controller.refresh();
    expect(chips()).toEqual(["Time's up", "1:02:04"]);
  });

  it("clears a countdown with one click", async () => {
    const { chips, click, requests } = await install([timer("a", 90), timer("b", 60)]);
    await click('[data-timer-id="a"]');
    expect(requests).toEqual([{ type: "timer-clear", timerId: "a" }]);
    expect(chips()).toEqual(["1:00"]);
  });

  it("enlarges and restores the cell only while the role shares its window", async () => {
    const { click, controller, requests, root, state } = await install([], false);
    const item = root.querySelector<HTMLElement>(".cell-item")!;
    expect([item.hidden, item.textContent]).toEqual([false, "Enlarge this cell"]);
    await click(".cell-item");
    expect(requests).toEqual([{ type: "toggle-cell" }]);
    expect(item.textContent).toBe("Restore all cells");
    state.cellEnlarged = undefined;
    await controller.refresh();
    expect(item.hidden).toBe(true);
  });

  it("reads the current cell state when the menu opens", async () => {
    const { root, state } = await install();
    const item = root.querySelector<HTMLElement>(".cell-item")!;
    expect(item.hidden).toBe(true);
    state.cellEnlarged = true;
    root.querySelector(".trigger")!.dispatchEvent(new Event("pointerenter"));
    await vi.advanceTimersByTimeAsync(0);
    expect([item.hidden, item.textContent]).toEqual([false, "Restore all cells"]);
  });

  it("asks for the extension menu only while the role runs one with a page", async () => {
    const { click, controller, requests, root, state } = await install();
    const item = root.querySelector<HTMLElement>(".extension-item")!;
    expect(item.hidden).toBe(true);
    state.hasExtensionPages = true;
    await controller.refresh();
    expect([item.hidden, item.textContent]).toEqual([false, "Extensions…"]);
    await click(".extension-item");
    expect(requests).toEqual([{ type: "extension-menu" }]);
    expect(root.querySelector<HTMLElement>(".action-menu")!.hidden).toBe(true);
  });

  it("stops ticking after dispose", async () => {
    const { controller } = await install([timer("a", 90)]);
    controller.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("requests a screenshot after the menu left the page", async () => {
    const { click, requests, root } = await install();
    const menu = root.querySelector<HTMLElement>(".action-menu")!;
    menu.hidden = false;
    await click(".screenshot-item");
    expect(menu.hidden).toBe(true);
    expect(requests).toEqual([]);
    await vi.advanceTimersByTimeAsync(40);
    expect(requests).toEqual([{ type: "screenshot" }]);
  });
});
