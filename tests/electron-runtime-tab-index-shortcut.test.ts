import { describe, expect, it, vi } from "vitest";

import type { ElectronCoreCommandPort } from "../src/electron/main/coreApiDispatcher";
import { activateRuntimeTabAtPosition } from "../src/electron/main/runtimeTabIndexShortcut";

const target = {
  activeTabId: "a", parentNativeHostId: 1, topologyRevision: 4, windowGeneration: 2, windowId: "window-1"
};

function setup(windowGeneration = 2) {
  const activate = vi.fn(async (_tabId: string) => undefined);
  const invoke = vi.fn(async () => ({ logicalWindows: [
    { windowId: "other", windowGeneration: 2, activeTabId: "x", tabs: [{ id: "x", hidden: false }] },
    { windowId: "window-1", windowGeneration, activeTabId: "a", tabs: [
      { id: "a", hidden: false }, { id: "hidden", hidden: true }, { id: "b", hidden: false }, { id: "c", hidden: false }
    ] }
  ] }));
  const core = { invoke } as unknown as ElectronCoreCommandPort;
  return { activate, invoke, press: (position: number, focused: typeof target | null = target) =>
    activateRuntimeTabAtPosition({ core, target: focused, position, activate }) };
}

describe("runtime tab position shortcut", () => {
  it("counts visible tabs of the focused window and uses 9 for the last one", async () => {
    const { activate, press } = setup();
    await press(2);
    await press(9);
    expect(activate.mock.calls).toEqual([["b"], ["c"]]);
  });

  it("does nothing for the current tab, a missing position or the main window", async () => {
    const { activate, invoke, press } = setup();
    await press(1);
    await press(7);
    await press(2, null);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(activate).not.toHaveBeenCalled();
  });

  it("ignores a window that was replaced after the key press", async () => {
    const { activate, press } = setup(3);
    await press(2);
    expect(activate).not.toHaveBeenCalled();
  });
});
