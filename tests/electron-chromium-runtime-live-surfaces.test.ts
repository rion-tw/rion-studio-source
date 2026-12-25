import { describe, expect, it } from "vitest";
import type { EmbeddedTabEffectRecord } from "../src/shared/generated";
import { isCoreEffectEventContinuation } from "../src/electron/main/coreEffectContinuation";
import { createTab, harness, loadRoles, loadWebSurfaces, type Harness } from
  "./support/electronChromiumRuntimeEffectExecutorHarness";
import { effect, globalWebProfile, mixedTab, rolePaths, tab, webTab } from
  "./support/electronChromiumRuntimeEffectFixtures";

type Platform = "macos" | "windows";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

async function run(subject: Harness, request: ReturnType<typeof effect>) {
  const execution = await subject.executor.execute(request);
  if (!isCoreEffectEventContinuation(execution)) throw new Error("missing continuation");
  return execution;
}

function follow(
  windows: readonly Readonly<{ windowId: string; tabIds: string[]; topologyRevision: number }>[],
  ownerTabId?: string
) {
  return effect(windows[0]!.windowId, {
    type: "embeddedFollowRoleOwnership", lifecycleEpoch: 1,
    roles: ownerTabId ? [{ roleId: "role-1", runtime: "embedded", state: "launching",
      owner: { tabId: ownerTabId, slotId: "slot-1", generation: 1 } }] : [],
    windows: windows.map(({ windowId, tabIds, topologyRevision }) => ({
      windowId, windowGeneration: 3, topologyRevision, tabIds,
      tabPhases: tabIds.map((tabId) => ({ tabId, phase: "ready" as const })),
      hiddenTabIds: [], ...(tabIds[0] ? { activeTabId: tabIds[0] } : {})
    })),
    revealWindowIds: [], focusWindowIds: []
  });
}

function loadRoleEffect(roleId = "role-1") {
  return effect("tab-1", {
    type: "embeddedLoadRoles", roles: [{ roleId, resolvedEngine: "chromium",
      url: `https://${roleId}.test/play`, zoomFactor: 1 }]
  });
}

function loadWebEffect(specification: EmbeddedTabEffectRecord) {
  const view = specification.roles.find((role) => role.web)!;
  return effect(specification.tabId, {
    type: "embeddedLoadWebSurfaces", tabId: specification.tabId,
    attemptGeneration: specification.attemptGeneration!, profile: globalWebProfile(),
    surfaces: [{ surfaceId: view.role.id, slotId: "web-slot-1", url: view.web!.lastUrl!,
      zoomFactor: view.zoomFactor, resolvedEngine: "chromium" }]
  });
}

function pendingRole(platform: Platform) {
  const navigation = deferred();
  const subject = harness(async (input) => {
    input.onAttached?.();
    await navigation.promise;
    return { roleId: input.roleId, generation: input.generation,
      parentId: input.parent.id, url: input.url };
  }, platform);
  return { navigation, subject };
}

function pendingWeb(platform: Platform) {
  const navigation = deferred();
  const subject = harness(undefined, platform);
  subject.createWebSurface.mockImplementation(async (input) => {
    input.onAttached?.();
    await navigation.promise;
    return { surfaceId: input.surfaceId, slotId: input.slotId, generation: input.generation,
      parentId: input.parent.id, url: input.url };
  });
  return { navigation, subject };
}

describe("Chromium runtime surfaces read at use time", () => {
  it("relayouts surfaces created after the last projection and skips closed ones", async () => {
    const subject = harness(undefined, "windows");
    const specification = mixedTab();
    await createTab(subject, specification);
    let relayout!: () => Promise<void>;
    Object.assign(subject.hosts[0]!, {
      bindRuntimeWindowLayout: (next: () => Promise<void>) => { relayout = next; }
    });
    await subject.executor.execute(follow([
      { windowId: "mixed-window-1", tabIds: ["mixed-tab-1"], topologyRevision: 8 }
    ], "mixed-tab-1"));
    await (await run(subject, effect("mixed-tab-1", {
      type: "embeddedLoadRoles", roles: [{ roleId: "role-1", resolvedEngine: "chromium",
        url: "https://role-1.test/play", zoomFactor: 1 }]
    }))).completion;
    subject.setBounds.mockClear();
    await relayout();
    expect(subject.setBounds).toHaveBeenCalledWith("role-1", 1, expect.anything());

    await (await run(subject, effect("role-1", {
      type: "embeddedDestroyRole", roleId: "role-1"
    }))).completion;
    subject.setBounds.mockClear();
    await relayout();
    expect(subject.setBounds).not.toHaveBeenCalled();
  });

  it("forgets every quarantined Web surface so its slot can load again", async () => {
    const subject = harness();
    const specification = webTab();
    await createTab(subject, specification);
    await loadWebSurfaces(subject, specification);
    subject.setWebVisible.mockImplementationOnce(() => { throw new Error("native visibility failed"); });
    const visibility = await run(subject, effect("web-window-1", {
      type: "embeddedSetRuntimeWindowVisibility", lifecycleEpoch: 1, windowId: "web-window-1",
      windowGeneration: 3, topologyRevision: 7,
      appkitIdentity: subject.hosts[0]!.appKitIdentity, visible: false
    }));
    await expect(visibility.completion).rejects.toMatchObject({
      code: "CHROMIUM_RUNTIME_WINDOW_VISIBILITY_HOST_QUARANTINED"
    });
    expect(subject.closeWebSurface).toHaveBeenCalledWith("web-surface-1", 1);
    expect(subject.executor.snapshot()).toEqual({ windows: [], tabs: [], roles: [], webSurfaces: [] });
  });

  it("forgets a quarantined Windows Role so another tab can own it", async () => {
    const subject = harness(undefined, "windows");
    await createTab(subject);
    await loadRoles(subject);
    subject.setZoomFactor.mockImplementationOnce(() => { throw new Error("native zoom failed"); });
    subject.setBounds.mockImplementation(() => { throw new Error("native bounds failed"); });
    await expect(subject.executor.execute(follow([
      { windowId: "window-1", tabIds: ["tab-1"], topologyRevision: 8 }
    ]))).rejects.toMatchObject({
      code: "ELECTRON_CHROMIUM_WINDOWS_PROJECTION_COMPENSATION_FAILED"
    });
    expect(subject.executor.snapshot()).toEqual({ windows: [], tabs: [], roles: [], webSurfaces: [] });
    subject.setBounds.mockReset();
    const next = tab("tab-2", "window-2");
    await createTab(subject, next);
    await loadRoles(subject, next);
    expect(subject.executor.snapshot().roles).toMatchObject([{ roleId: "role-1", tabId: "tab-2" }]);
  });

  it("launches a Role on the store Core currently resolves", async () => {
    const subject = harness();
    await createTab(subject);
    await loadRoles(subject);
    await (await run(subject, effect("tab-1", {
      type: "embeddedDestroyTab", tabId: "tab-1"
    }))).completion;
    const fresh = { ...rolePaths("role-1"), chromiumUserDataDir: "/RionData/roles/role-1/browser/chromium-fresh" };
    subject.resolvePaths.mockResolvedValue(fresh);
    const next = tab("tab-2", "window-2");
    await createTab(subject, next);
    await loadRoles(subject, next);
    expect(subject.createSurface).toHaveBeenLastCalledWith(expect.objectContaining({ rolePaths: fresh }));
  });

  it.each(["macos", "windows"] as const)("follows a tab mute committed while %s surfaces load", async (platform) => {
    const role = pendingRole(platform);
    const specification = mixedTab();
    await createTab(role.subject, specification);
    const load = await run(role.subject, effect("mixed-tab-1", {
      type: "embeddedLoadRoles", roles: [{ roleId: "role-1", resolvedEngine: "chromium",
        url: "https://role-1.test/play", zoomFactor: 1 }]
    }));
    // The Web slot has no surface yet, as after a failed or pending slot load.
    await role.subject.executor.execute(effect("mixed-tab-1", {
      type: "embeddedSetTabAudioMuted", tabId: "mixed-tab-1", windowId: "mixed-window-1",
      attemptGeneration: specification.attemptGeneration!,
      roles: [{ roleId: "role-1", ownerGeneration: 1 }],
      webSurfaces: [{ surfaceId: "web-surface-1", slotId: "web-slot-1" }],
      previousMuted: false, muted: true
    }));
    role.navigation.resolve();
    await load.completion;
    expect(role.subject.setAudioMuted).toHaveBeenLastCalledWith("role-1", 1, true);

    await (await run(role.subject, loadWebEffect(specification))).completion;
    expect(role.subject.createWebSurface).toHaveBeenCalledWith(expect.objectContaining({ audioMuted: true }));
  });

  it("completes a Role load whose tab moved to another window", async () => {
    const { navigation, subject } = pendingRole("windows");
    await createTab(subject, tab("tab-1", "window-1"));
    await createTab(subject, tab("tab-2", "window-2", ["role-2"]));
    const load = await run(subject, loadRoleEffect());
    await subject.executor.execute(follow([
      { windowId: "window-1", tabIds: [], topologyRevision: 8 },
      { windowId: "window-2", tabIds: ["tab-1", "tab-2"], topologyRevision: 8 }
    ]));
    expect(subject.reparentRole).toHaveBeenCalledWith("role-1", 1, subject.hosts[1]);
    navigation.resolve();
    await load.completion;
    expect(subject.closeRole).not.toHaveBeenCalled();
    expect(subject.executor.snapshot().roles).toMatchObject([{ roleId: "role-1", windowId: "window-2" }]);
  });

  it("completes a Web load whose tab moved to another window", async () => {
    const { navigation, subject } = pendingWeb("windows");
    const specification = webTab();
    await createTab(subject, specification);
    await createTab(subject, webTab("web-tab-2", "web-window-2", ["web-surface-2"]));
    const load = await run(subject, loadWebEffect(specification));
    await subject.executor.execute(follow([
      { windowId: "web-window-1", tabIds: [], topologyRevision: 8 },
      { windowId: "web-window-2", tabIds: ["web-tab-1", "web-tab-2"], topologyRevision: 8 }
    ]));
    expect(subject.reparentWebSurface).toHaveBeenCalledWith("web-surface-1", 1, subject.hosts[1]);
    navigation.resolve();
    await load.completion;
    expect(subject.closeWebSurface).not.toHaveBeenCalled();
    expect(subject.executor.snapshot().webSurfaces).toMatchObject([
      { surfaceId: "web-surface-1", windowId: "web-window-2" }
    ]);
  });

  it("names the current window of a moved Web surface", async () => {
    const subject = harness(undefined, "windows");
    const specification = webTab();
    await createTab(subject, specification);
    await createTab(subject, webTab("web-tab-2", "web-window-2", ["web-surface-2"]));
    await (await run(subject, loadWebEffect(specification))).completion;
    expect(subject.executor.webSurfaceWindow("web-surface-1", 1))
      .toEqual({ windowId: "web-window-1", windowGeneration: 3 });
    await subject.executor.execute(follow([
      { windowId: "web-window-1", tabIds: [], topologyRevision: 8 },
      { windowId: "web-window-2", tabIds: ["web-tab-1", "web-tab-2"], topologyRevision: 8 }
    ]));
    expect(subject.executor.webSurfaceWindow("web-surface-1", 1)?.windowId).toBe("web-window-2");
    expect(subject.executor.webSurfaceWindow("web-surface-1", 2)).toBeNull();
  });

  it("includes a loading Role in a window zoom", async () => {
    const { navigation, subject } = pendingRole("macos");
    subject.surfaces.readProjection = () => ({
      bounds: { x: 0, y: 44, width: 500, height: 656 }, visible: true,
      zoomFactor: (subject.setZoomFactor.mock.lastCall?.[2] as number | undefined) ?? 1
    });
    await createTab(subject);
    const load = await run(subject, loadRoleEffect());
    await subject.executor.execute({
      ...effect("window-1", { type: "embeddedSetRuntimeWindowZoom", windowId: "window-1",
        windowGeneration: 3, topologyRevision: 7, previousZoomFactor: 1, zoomFactor: 1.2 }),
      completionPolicy: "eventBound", deadlineMs: undefined
    });
    expect(subject.setZoomFactor).toHaveBeenLastCalledWith("role-1", 1, 1.2);
    navigation.resolve();
    await load.completion;
  });

  it("still loads a slot whose tab moved while its placeholder was laid out", async () => {
    const subject = harness(undefined, "windows");
    const specification = mixedTab();
    await createTab(subject, specification);
    await createTab(subject, tab("tab-2", "window-2", ["role-2"]));
    const layout = deferred();
    const started = deferred();
    const bounds = await subject.resolveRoleBounds(specification);
    subject.resolveRoleBounds.mockImplementationOnce(async () => {
      started.resolve();
      await layout.promise;
      return bounds;
    });
    const view = specification.roles.find((role) => !role.web)!;
    const load = await run(subject, effect("mixed-tab-1", {
      type: "embeddedLoadWorkspaceSlots", tabId: "mixed-tab-1",
      attemptGeneration: specification.attemptGeneration!, profile: globalWebProfile(), surfaces: [],
      roles: [{ roleId: "role-1", resolvedEngine: "chromium",
        url: view.role.launchUrl, zoomFactor: view.zoomFactor }]
    }));
    await started.promise;
    await subject.executor.execute(follow([
      { windowId: "mixed-window-1", tabIds: [], topologyRevision: 8 },
      { windowId: "window-2", tabIds: ["mixed-tab-1", "tab-2"], topologyRevision: 8 }
    ], "mixed-tab-1"));
    layout.resolve();
    await load.completion;
    expect(subject.createSurface).toHaveBeenCalledWith(expect.objectContaining({
      roleId: "role-1", parent: subject.hosts[1]
    }));
    expect(subject.reportSlotLoad).toHaveBeenLastCalledWith(expect.objectContaining({
      phase: "ready", windowId: "window-2"
    }));
  });
});
