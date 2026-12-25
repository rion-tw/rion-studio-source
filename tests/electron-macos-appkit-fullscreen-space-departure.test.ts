import { describe, expect, it, vi } from "vitest";
import { isCoreEffectEventContinuation } from "../src/electron/main/coreEffectContinuation";
import { appKitActiveSpace } from "../src/electron/main/macosAppKitRuntimeEventPorts";
import type { ChromiumRuntimeHostPort } from "../src/electron/main/chromiumRuntimeHostPorts";
import { effect } from "./support/electronChromiumRuntimeEffectFixtures";
import { harness } from "./support/electronChromiumRuntimeEffectExecutorHarness";
import { capturedWindowPlacement, Fixture, target } from
  "./support/macosAppKitRuntimeHostFactoryFixtures";

const settle = () => new Promise<void>(resolve => { setImmediate(resolve); });

function savedWindowSubject() {
  const fixture = new Fixture();
  fixture.configureWindow = window => {
    window.destroyEmitsClosed = true;
    vi.spyOn(window, "setFullScreen").mockImplementation(() => undefined);
  };
  const subject = harness(undefined, "macos");
  const hosts: ChromiumRuntimeHostPort[] = [];
  subject.createEmptyHost.mockImplementation(async (
    ...args: Parameters<Fixture["factory"]["createEmpty"]>
  ) => {
    const host = await fixture.factory.createEmpty(...args);
    hosts.push(host);
    return host;
  });
  const launchTarget = target({ presentation: "fullscreen" });
  const emit = (index: number, action: Record<string, unknown>) => fixture.addon.emit(index, {
    type: "action", identity: hosts[index]!.appKitIdentity!, action
  });
  /** Runs Core's empty saved-window Show up to its native focus admission. */
  const show = async (index: number) => {
    const fence = { windowId: launchTarget.windowId, windowGeneration: 8 + index, topologyRevision: 8 + index };
    const execution = await subject.executor.execute(effect("embedded-runtime", {
      type: "embeddedFollowRoleOwnership", lifecycleEpoch: 1, roles: [],
      windows: [{ ...fence, tabIds: [], tabPhases: [], hiddenTabIds: [] }],
      target: launchTarget, revealWindowIds: [fence.windowId], focusWindowIds: [fence.windowId]
    }, `show-${index}`));
    if (!isCoreEffectEventContinuation(execution)) throw new Error("Expected ownership continuation.");
    const outcome = vi.fn();
    const completion = execution.completion.then(
      () => outcome("applied"),
      (error: unknown) => outcome((error as { code?: string }).code)
    );
    fixture.windows[index]!.focused = true;
    emit(index, { type: "windowFocusChanged", sourceWindowId: fence.windowId,
      focused: true, minimized: false, visible: true });
    await settle();
    return { completion, native: fixture.windows[index]!, outcome };
  };
  const enter = (index: number) => {
    fixture.windows[index]!.fullScreen = true;
    emit(index, capturedWindowPlacement(launchTarget.windowId, fixture.windows[index]!));
  };
  const close = (index: number) => subject.executor.execute(effect(launchTarget.windowId, {
    type: "embeddedRetireProvisionedWindow", windowId: launchTarget.windowId,
    windowGeneration: 8 + index, topologyRevision: 8 + index
  }, `close-${index}`));
  return { close, emit, enter, fixture, launchTarget, show, subject };
}

async function closedFullscreenWindow(readActiveFullscreenSpace: () => boolean) {
  const subject = savedWindowSubject();
  const first = await subject.show(0);
  expect(first.native.setFullScreen).toHaveBeenCalledExactlyOnceWith(true);
  subject.enter(0);
  await first.completion;
  expect(first.outcome).toHaveBeenCalledExactlyOnceWith("applied");
  const controller = subject.fixture.addon.controllers[0]!;
  controller.readActiveFullscreenSpace = () => {
    // AppKit can answer only while the exact controller is still attached.
    expect(controller.destroyed).toBe(false);
    return readActiveFullscreenSpace();
  };
  await subject.close(0);
  expect(subject.fixture.windows[0]!.destroyed).toBe(true);
  return subject;
}

describe("macOS saved fullscreen window shown again after closing", () => {
  it("enters fullscreen once the closed window's active Space has left", async () => {
    const { enter, fixture, show } = await closedFullscreenWindow(() => true);
    const second = await show(1);
    expect(second.native.setFullScreen).not.toHaveBeenCalled();
    expect(second.outcome).not.toHaveBeenCalled();

    fixture.activeSpaceChanged();
    await settle();
    expect(second.native.setFullScreen).toHaveBeenCalledExactlyOnceWith(true);
    enter(1);
    await second.completion;
    expect(second.outcome).toHaveBeenCalledExactlyOnceWith("applied");
    expect(fixture.onError).not.toHaveBeenCalled();
  });

  it("does not wait when the Space already left before the reopen", async () => {
    const { fixture, show } = await closedFullscreenWindow(() => true);
    fixture.activeSpaceChanged();
    const second = await show(1);
    expect(second.native.setFullScreen).toHaveBeenCalledExactlyOnceWith(true);
  });

  it.each<readonly [string, () => boolean]>([
    ["owned no active fullscreen Space", () => false],
    ["could not read its Space", () => { throw new Error("native readback failed"); }]
  ])("does not wait for a closed window that %s", async (_name, read) => {
    const { fixture, show } = await closedFullscreenWindow(read);
    const second = await show(1);
    expect(second.native.setFullScreen).toHaveBeenCalledExactlyOnceWith(true);
    expect(fixture.onError).not.toHaveBeenCalled();
  });

  it("ends a refused Show, closes its host and lets the row be shown again", async () => {
    const { emit, enter, fixture, launchTarget, show, subject } = savedWindowSubject();
    const refused = await show(0);
    expect(refused.native.setFullScreen).toHaveBeenCalledOnce();
    emit(0, { type: "windowFullscreenEntryFailed", sourceWindowId: launchTarget.windowId });
    await refused.completion;
    expect(refused.outcome).toHaveBeenCalledExactlyOnceWith(
      "ELECTRON_MACOS_APPKIT_FULLSCREEN_ENTRY_REJECTED"
    );
    expect(refused.native.setFullScreen).toHaveBeenCalledOnce();
    expect(refused.native.destroyed).toBe(true);
    expect(subject.executor.snapshot().windows).toEqual([]);
    expect(fixture.onAction).not.toHaveBeenCalled();

    const next = await show(1);
    enter(1);
    await next.completion;
    expect(next.outcome).toHaveBeenCalledExactlyOnceWith("applied");
    expect(fixture.onError).not.toHaveBeenCalled();
  });

  it("rejects a refused entry that names another native window", async () => {
    const { emit, fixture, show } = savedWindowSubject();
    await show(0);
    emit(0, { type: "windowFullscreenEntryFailed", sourceWindowId: "window-other" });
    expect(fixture.onError).toHaveBeenCalledWith(expect.objectContaining({
      code: "ELECTRON_MACOS_APPKIT_FULLSCREEN_ENTRY_SOURCE_STALE"
    }));
  });

  it("listens to the NSWorkspace active-Space notification", () => {
    const subscribeWorkspaceNotification = vi.fn<
      Electron.SystemPreferences["subscribeWorkspaceNotification"]
    >(() => 1);
    const listener = vi.fn();
    appKitActiveSpace({ subscribeWorkspaceNotification }).subscribe(listener);
    expect(subscribeWorkspaceNotification).toHaveBeenCalledExactlyOnceWith(
      "NSWorkspaceActiveSpaceDidChangeNotification", expect.any(Function)
    );
    subscribeWorkspaceNotification.mock.calls[0]![1]("", {}, "");
    expect(listener).toHaveBeenCalledExactlyOnceWith();
  });
});
