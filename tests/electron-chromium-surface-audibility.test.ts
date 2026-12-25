import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { ChromiumRoleSurfaceWebContentsPort } from
  "../src/electron/main/chromiumRoleSurfacePorts";
import { observeChromiumSurfaceAudibility } from
  "../src/electron/main/chromiumSurfaceAudibility";

describe("Chromium surface audibility", () => {
  it("publishes each change once and ends the sound of a destroyed surface", () => {
    const contents = new EventEmitter();
    const changed = vi.fn();
    observeChromiumSurfaceAudibility(
      contents as unknown as ChromiumRoleSurfaceWebContentsPort, changed);
    for (const audible of [false, true, true, false, true]) {
      contents.emit("audio-state-changed", { audible });
    }
    expect(changed.mock.calls).toEqual([[true], [false], [true]]);
    contents.emit("destroyed");
    expect(changed).toHaveBeenLastCalledWith(false);
    expect(contents.eventNames()).toEqual([]);
  });

  it("listens to nothing without an owner", () => {
    const contents = new EventEmitter();
    observeChromiumSurfaceAudibility(
      contents as unknown as ChromiumRoleSurfaceWebContentsPort, undefined);
    expect(contents.eventNames()).toEqual([]);
  });
});
