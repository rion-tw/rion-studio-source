import { describe, expect, it, vi } from "vitest";

import { readCoherentInspection } from "./coherent-inspection";

const stale = () => new Error("Fullscreen toolbar w has stale preference, presentation, or native fences: {}");

describe("coherent native inspection", () => {
  it("reads again while the native projection is behind Core", async () => {
    const read = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(stale())
      .mockRejectedValueOnce(new Error("Game Window w has a stale Core/native Chromium fence: {}"))
      .mockResolvedValue("coherent");
    await expect(readCoherentInspection(read, { interval: 1 })).resolves.toBe("coherent");
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("fails with the evidence when the fence stays stale", async () => {
    await expect(readCoherentInspection(() => Promise.reject(stale()), { interval: 1, timeout: 20 }))
      .rejects.toThrow("has stale preference, presentation, or native fences");
  });

  it("never repeats any other failure", async () => {
    const read = vi.fn(() => Promise.reject(new Error("has divergent Core/browser/native ownership.")));
    await expect(readCoherentInspection(read, { interval: 1 })).rejects.toThrow("divergent");
    expect(read).toHaveBeenCalledOnce();
  });
});
