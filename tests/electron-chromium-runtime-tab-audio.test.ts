import { describe, expect, it } from "vitest";
import type { CreateChromiumGlobalWebSurfaceInput } from
  "../src/electron/main/chromiumGlobalWebSurfaceRegistry";
import type { CreateChromiumRoleSurfaceInput } from
  "../src/electron/main/chromiumRoleSurfaceRegistryTypes";
import { createTab, harness, loadRoles, loadWebSurfaces, type Harness } from
  "./support/electronChromiumRuntimeEffectExecutorHarness";
import { effect, mixedTab, tab } from "./support/electronChromiumRuntimeEffectFixtures";

async function mixedSubject() {
  const subject = harness();
  const specification = mixedTab();
  await createTab(subject, specification);
  await loadRoles(subject, { ...specification, roles: [specification.roles[0]!] });
  await loadWebSurfaces(subject, specification);
  const refresh = subject.hosts[0]!.refreshAppKitTabAudio;
  refresh.mockClear();
  return { subject, specification, refresh };
}

const roleSurface = (subject: Harness): CreateChromiumRoleSurfaceInput =>
  subject.createSurface.mock.lastCall![0];
const webSurface = (subject: Harness): CreateChromiumGlobalWebSurfaceInput =>
  subject.createWebSurface.mock.lastCall![0];

describe("Chromium runtime tab audio", () => {
  it("publishes a tab's sound once however many of its surfaces are playing", async () => {
    const { subject, refresh } = await mixedSubject();
    expect(subject.readTabAudio("mixed-tab-1")).toEqual({ audible: false, audioMuted: false });

    roleSurface(subject).onAudibleChange!(true);
    expect(subject.readTabAudio("mixed-tab-1")).toEqual({ audible: true, audioMuted: false });
    webSurface(subject).onAudibleChange!(true);
    roleSurface(subject).onAudibleChange!(false);
    expect(subject.readTabAudio("mixed-tab-1")!.audible).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(1);

    webSurface(subject).onAudibleChange!(false);
    expect(subject.readTabAudio("mixed-tab-1")!.audible).toBe(false);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("publishes a mute only after every surface accepted it", async () => {
    const { subject, specification, refresh } = await mixedSubject();
    const mute = effect("mixed-tab-1", {
      type: "embeddedSetTabAudioMuted", tabId: "mixed-tab-1", windowId: "mixed-window-1",
      attemptGeneration: specification.attemptGeneration!,
      roles: [{ roleId: "role-1", ownerGeneration: 1 }],
      webSurfaces: [{ surfaceId: "web-surface-1", slotId: "web-slot-1" }],
      previousMuted: false, muted: true
    });
    subject.setWebAudioMuted.mockImplementationOnce(() => { throw new Error("native mute failed"); });
    await expect(async () => subject.executor.execute(mute)).rejects.toMatchObject({
      code: "ELECTRON_CHROMIUM_AUDIO_APPLY_FAILED"
    });
    expect(subject.readTabAudio("mixed-tab-1")!.audioMuted).toBe(false);
    expect(refresh).not.toHaveBeenCalled();

    let shown: unknown;
    refresh.mockImplementation(() => { shown = subject.readTabAudio("mixed-tab-1"); });
    await subject.executor.execute(mute);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(shown).toEqual({ audible: false, audioMuted: true });
  });

  it("follows the tab to another window and forgets a closed one", async () => {
    const subject = harness(undefined, "windows");
    await createTab(subject, tab("tab-1", "window-1"));
    await createTab(subject, tab("tab-2", "window-2", ["role-2"]));
    await loadRoles(subject, tab("tab-1", "window-1"));
    const surface = subject.createSurface.mock.lastCall![0] as CreateChromiumRoleSurfaceInput;
    await subject.executor.execute(effect("window-1", {
      type: "embeddedFollowRoleOwnership", lifecycleEpoch: 1, roles: [],
      windows: [["window-1", []], ["window-2", ["tab-1", "tab-2"]]].map(([windowId, tabIds]) => ({
        windowId: windowId as string, windowGeneration: 3, topologyRevision: 8,
        tabIds: tabIds as string[], hiddenTabIds: [],
        tabPhases: (tabIds as string[]).map((tabId) => ({ tabId, phase: "ready" as const })),
        ...(tabIds!.length ? { activeTabId: "tab-1" } : {})
      })),
      revealWindowIds: [], focusWindowIds: []
    }));
    for (const host of subject.hosts) host.refreshAppKitTabAudio.mockClear();
    surface.onAudibleChange!(true);
    expect(subject.hosts[0]!.refreshAppKitTabAudio).not.toHaveBeenCalled();
    expect(subject.hosts[1]!.refreshAppKitTabAudio).toHaveBeenCalledTimes(1);
    expect(subject.readTabAudio("missing-tab")).toBeNull();
  });
});
