import { vi } from "vitest";

// `vi.waitFor` checks again only every 50 ms, although nearly every condition here
// holds a few microtasks after the first check. Polling sooner keeps the condition
// and the deadline. Fake timers advance by the interval, so they keep the default.
const waitFor = vi.waitFor;
vi.waitFor = (callback, options) => waitFor(callback, vi.isFakeTimers() ? options : {
  interval: 5,
  ...(typeof options === "number" ? { timeout: options } : options)
});
