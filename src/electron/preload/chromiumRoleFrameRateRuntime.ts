/**
 * Main-world gate that slows a game page's drawing while the player works
 * elsewhere (see docs/background-frame-rate.md). Serialized into the page by
 * `contextBridge.executeInMainWorld`, so it must stay self-contained.
 *
 * - Chromium's own document focus decides which page is being operated. It is
 *   read when the page asks for a frame, so there is no copied focus state.
 * - A focused page, and every page at limit 0, uses the browser's native
 *   `requestAnimationFrame` directly.
 * - An unfocused page's callbacks wait for the next due time and then run
 *   together inside one native frame. Regaining focus runs them at the next
 *   native frame instead.
 *
 * Returns a setter for live changes of the limit (frames per second, 0 = off).
 */
export function installChromiumRoleFrameRateRuntime(initialLimit: number): (limit: number) => void {
  // A callback id the native counter does not reach in a page's lifetime.
  const FIRST_GATED_ID = 0x40000000;
  // The wait ends slightly early so the native frame lands on the due refresh.
  const EARLY_MS = 4;
  const nativeRequest = window.requestAnimationFrame.bind(window);
  const nativeCancel = window.cancelAnimationFrame.bind(window);
  const startTimer = window.setTimeout.bind(window);
  const stopTimer = window.clearTimeout.bind(window);
  const hasFocus = document.hasFocus.bind(document);
  const now = performance.now.bind(performance);
  const waiting = new Map<number, FrameRequestCallback>();
  let interval = 0;
  let nextDue = 0;
  let nextId = FIRST_GATED_ID;
  let timer: number | undefined;
  let framePending = false;

  const run = (timestamp: number) => {
    framePending = false;
    // Keeping the phase holds the average rate on displays whose refresh
    // interval does not divide the limit.
    nextDue = timestamp - nextDue < interval ? nextDue + interval : timestamp + interval;
    for (const id of [...waiting.keys()]) {
      const callback = waiting.get(id);
      if (!callback) continue;
      waiting.delete(id);
      try {
        callback(timestamp);
      } catch (error) {
        window.reportError(error);
      }
    }
  };
  const requestFrame = () => {
    timer = undefined;
    framePending = true;
    nativeRequest(run);
  };
  const schedule = () => {
    if (timer !== undefined || framePending) return;
    const wait = nextDue - now() - EARLY_MS;
    // event-topology: presentation (spacing between frames of an unfocused page)
    if (wait > 0) timer = startTimer(requestFrame, wait);
    else requestFrame();
  };
  const release = () => {
    if (timer === undefined || (interval > 0 && !hasFocus())) return;
    stopTimer(timer);
    requestFrame();
  };

  window.requestAnimationFrame = function requestAnimationFrame(callback: FrameRequestCallback): number {
    if (interval === 0 || typeof callback !== "function" || hasFocus()) return nativeRequest(callback);
    const id = nextId++;
    waiting.set(id, callback);
    schedule();
    return id;
  };
  window.cancelAnimationFrame = function cancelAnimationFrame(id: number): void {
    if (!waiting.delete(id)) nativeCancel(id);
  };
  window.addEventListener("focus", release, true);

  const apply = (limit: number) => {
    interval = limit > 0 ? 1000 / limit : 0;
    nextDue = 0;
    release();
  };
  apply(initialLimit);
  return apply;
}
