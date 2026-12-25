import { afterEach, describe, expect, it, vi } from "vitest";

import { installChromiumRoleFrameRateRuntime } from
  "../src/electron/preload/chromiumRoleFrameRateRuntime";

/** A display that refreshes every `refreshMs`, driven one refresh at a time. */
function page(refreshMs = 1000 / 60) {
  let time = 0;
  let nextNativeId = 1;
  let nextTimerId = 1;
  let focused = true;
  const frames = new Map<number, FrameRequestCallback>();
  const timers = new Map<number, { at: number; run: () => void }>();
  const focusListeners: Array<() => void> = [];
  const reportError = vi.fn();
  const nativeRequest = vi.fn((callback: FrameRequestCallback) => {
    if (typeof callback !== "function") throw new TypeError("not a function");
    frames.set(nextNativeId, callback);
    return nextNativeId++;
  });
  const window = {
    requestAnimationFrame: nativeRequest as (callback: FrameRequestCallback) => number,
    cancelAnimationFrame: (id: number) => { frames.delete(id); },
    setTimeout: (run: () => void, wait: number) => {
      timers.set(nextTimerId, { at: time + wait, run });
      return nextTimerId++;
    },
    clearTimeout: (id: number) => { timers.delete(id); },
    addEventListener: (_type: string, listener: () => void) => { focusListeners.push(listener); },
    reportError
  };
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", { hasFocus: () => focused });
  vi.stubGlobal("performance", { now: () => time });
  return {
    window,
    nativeRequest,
    reportError,
    timers,
    focus: (next: boolean) => {
      focused = next;
      if (next) focusListeners.forEach((listener) => listener());
    },
    refresh: (count = 1) => {
      for (let index = 0; index < count; index++) {
        const at = time + refreshMs;
        for (const [id, timer] of [...timers]) {
          if (timer.at > at) continue;
          time = Math.max(time, timer.at);
          timers.delete(id);
          timer.run();
        }
        time = at;
        const due = [...frames];
        for (const [id, callback] of due) if (frames.delete(id)) callback(time);
      }
    }
  };
}

function gameLoop(window: { requestAnimationFrame: (callback: FrameRequestCallback) => number }) {
  let drawn = 0;
  const draw = () => {
    drawn++;
    window.requestAnimationFrame(draw);
  };
  window.requestAnimationFrame(draw);
  return () => {
    const count = drawn;
    drawn = 0;
    return count;
  };
}

describe("background frame rate runtime", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [60, 30, 30], [60, 15, 15], [60, 10, 10], [120, 15, 15], [144, 30, 30]
  ])("draws a %i Hz page that lost focus at %i frames per second", (hz, limit, expected) => {
    const { window, focus, refresh } = page(1000 / hz);
    installChromiumRoleFrameRateRuntime(limit);
    const drawn = gameLoop(window);
    refresh(hz);
    expect(drawn()).toBe(hz);
    focus(false);
    refresh(hz * 4);
    expect(Math.abs(drawn() / 4 - expected)).toBeLessThanOrEqual(1);
  });

  it("returns to full speed on the next refresh after focus or a lifted limit", () => {
    const { window, focus, refresh, timers } = page();
    const setLimit = installChromiumRoleFrameRateRuntime(10);
    const drawn = gameLoop(window);
    focus(false);
    refresh(3);
    drawn();
    focus(true);
    refresh(5);
    expect(drawn()).toBe(5);
    focus(false);
    refresh(3);
    drawn();
    setLimit(0);
    refresh(5);
    expect(drawn()).toBe(5);
    expect(timers.size).toBe(0);
    setLimit(10);
    refresh(60);
    expect(drawn()).toBeLessThanOrEqual(12);
  });

  it("keeps native behavior while the limit is off", () => {
    const { window, nativeRequest, focus } = page();
    installChromiumRoleFrameRateRuntime(0);
    focus(false);
    const callback = () => undefined;
    expect(window.requestAnimationFrame(callback)).toBe(1);
    expect(nativeRequest).toHaveBeenCalledExactlyOnceWith(callback);
    expect(() => window.requestAnimationFrame(5 as never)).toThrow(TypeError);
  });

  it("cancels a waiting frame, runs the rest together and survives a throwing callback", () => {
    const { window, focus, refresh, reportError } = page();
    installChromiumRoleFrameRateRuntime(15);
    focus(false);
    const ran: string[] = [];
    window.requestAnimationFrame(() => { ran.push("first"); });
    refresh(1);
    const cancelled = window.requestAnimationFrame(() => { ran.push("cancelled"); });
    const failure = new Error("game frame failed");
    window.requestAnimationFrame(() => { throw failure; });
    let later = 0;
    window.requestAnimationFrame(() => {
      ran.push("second");
      window.cancelAnimationFrame(later);
    });
    later = window.requestAnimationFrame(() => { ran.push("cancelled in frame"); });
    window.cancelAnimationFrame(cancelled);
    refresh(6);
    expect(ran).toEqual(["first", "second"]);
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure);
  });

  it("stays self-contained so it can be serialized into the page", () => {
    const { window, focus, refresh } = page();
    const install = new Function(
      `return (${installChromiumRoleFrameRateRuntime.toString()});`
    )() as typeof installChromiumRoleFrameRateRuntime;
    install(15);
    const drawn = gameLoop(window);
    focus(false);
    refresh(60);
    expect(drawn()).toBeLessThanOrEqual(17);
  });
});
