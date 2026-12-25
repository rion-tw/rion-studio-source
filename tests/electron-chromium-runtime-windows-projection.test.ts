import type {
  EmbeddedRuntimeWindowProjectionRecord,
  EmbeddedTabEffectRecord
} from "../src/shared/generated";
import { describe, expect, it, vi } from "vitest";
import type {
  ChromiumRuntimeEffectExecutorInput,
  ChromiumRuntimeHostPort
} from "../src/electron/main/chromiumRuntimeEffectExecutor";
import type {
  ChromiumRuntimeRoleRecord,
  ChromiumRuntimeTabRecord,
  ChromiumRuntimeWindowRecord
} from "../src/electron/main/chromiumRuntimeAppKitProjection";
import { applyChromiumRuntimeWindowsProjection } from
  "../src/electron/main/chromiumRuntimeWindowsProjection";

function host(windowId: string, appKit = false): ChromiumRuntimeHostPort {
  return {
    id: windowId === "window-1" ? 1 : 2,
    logicalWindowId: windowId,
    contentView: { id: windowId } as unknown as ChromiumRuntimeHostPort["contentView"],
    close: vi.fn(async () => undefined),
    focus: vi.fn(),
    hide: vi.fn(),
    getContentBounds: () => ({ x: 0, y: 0, width: 900, height: 600 }),
    readProjection: () => ({
      displayId: 1,
      bounds: { x: 0, y: 0, width: 900, height: 600 },
      visible: true,
      focused: false,
      presentation: "normal"
    }),
    isDestroyed: () => false,
    isVisible: () => true,
    show: vi.fn(),
    applyWindowsChromeProjection: vi.fn(async () => undefined),
    ...(appKit ? { appKitIdentity: {
      logicalWindowId: windowId,
      launchGeneration: `launch-${windowId}`,
      nativeGeneration: 1
    } } : {})
  };
}

function windowRecord(nativeHost: ChromiumRuntimeHostPort): ChromiumRuntimeWindowRecord {
  const windowId = nativeHost.logicalWindowId;
  const tabId = windowId === "window-1" ? "tab-1" : "tab-2";
  return {
    host: nativeHost,
    hostTarget: {
      windowId,
      displayId: 1,
      scaleFactor: 2,
      workArea: { x: 0, y: 0, width: 1440, height: 900 },
      bounds: { x: 0, y: 0, width: 900, height: 600 },
      presentation: "normal"
    },
    tabIds: [tabId],
    hiddenTabIds: new Set(),
    activeTabId: tabId,
    windowGeneration: 3,
    topologyRevision: 7,
    lastAdapterSequence: 0,
    windowZoomFactor: windowId === "window-1" ? 0.8 : 1.25
  };
}

function tabRecord(tabId: string, windowId: string): ChromiumRuntimeTabRecord {
  return {
    specification: { tabId, target: windowRecord(host(windowId)).hostTarget } as EmbeddedTabEffectRecord,
    windowId,
    roleViews: new Map(),
    webViews: new Map(),
    audioMuted: false
  };
}

function projection(
  windowId: string,
  tabIds: string[],
  activeTabId?: string,
  hiddenTabIds: string[] = []
): EmbeddedRuntimeWindowProjectionRecord {
  return {
    windowId,
    windowGeneration: 3,
    topologyRevision: 8,
    tabIds,
    tabPhases: tabIds.map((tabId) => ({ phase: "ready", tabId })),
    hiddenTabIds,
    ...(activeTabId === undefined ? {} : { activeTabId })
  };
}

function harness(appKit = false) {
  const firstHost = host("window-1", appKit);
  const secondHost = host("window-2", appKit);
  const windows = new Map([
    ["window-1", windowRecord(firstHost)],
    ["window-2", windowRecord(secondHost)]
  ]);
  const tabs = new Map([
    ["tab-1", tabRecord("tab-1", "window-1")],
    ["tab-2", tabRecord("tab-2", "window-2")]
  ]);
  const roles = new Map<string, ChromiumRuntimeRoleRecord>([
    ["role-1", {
      roleId: "role-1", tabId: "tab-1", windowId: "window-1",
      generation: 1, ownerGeneration: 1, zoomFactor: 1.2
    }],
    ["role-2", {
      roleId: "role-2", tabId: "tab-2", windowId: "window-2",
      generation: 1, ownerGeneration: 1, zoomFactor: 1
    }]
  ]);
  const reparentRole = vi.fn(async () => undefined);
  const setBounds = vi.fn();
  const setVisible = vi.fn();
  const setZoomFactor = vi.fn();
  const quarantineWindows = vi.fn(async () => undefined);
  const ports = {
    layout: {
      resolveRoleBounds: vi.fn(async (tab: EmbeddedTabEffectRecord) => new Map([
        [tab.tabId === "tab-1" ? "role-1" : "role-2",
          { x: 0, y: 0, width: 900, height: 600 }]
      ])),
      resolveWorkspaceLayout: vi.fn(async (tab: EmbeddedTabEffectRecord) => ({
        contentBounds: { x: 0, y: 0, width: 900, height: 600 },
        dividers: [],
        roles: new Map([
          [tab.tabId === "tab-1" ? "role-1" : "role-2",
            { x: 0, y: 0, width: 900, height: 600 }]
        ]),
        visible: true
      }))
    },
    surfaces: {
      readProjection: vi.fn((roleId: string) => ({
        parentId: 1,
        bounds: { x: 0, y: 0, width: 900, height: 600 },
        visible: true,
        zoomFactor: roleId === "role-1" ? 0.96 : 1.25
      })),
      reparentRole,
      setBounds,
      setVisible,
      setZoomFactor
    },
    webSurfaces: {
      readProjection: vi.fn(),
      reparentSurface: vi.fn(),
      setBounds: vi.fn(),
      setVisible: vi.fn(),
      setZoomFactor: vi.fn()
    }
  } as unknown as ChromiumRuntimeEffectExecutorInput;
  const webSurfaces = new Map();
  const input = {
    ports,
    windows,
    tabs,
    roles,
    webSurfaces,
    liveSurfaces: () => ({ roles, webSurfaces }),
    quarantineWindows
  };
  return {
    firstHost, input, quarantineWindows, reparentRole, roles,
    setBounds, setVisible, setZoomFactor, tabs, windows
  };
}

describe("Windows Chromium runtime topology projection", () => {
  it("commits a scoped logical close while retaining exact resources for destruction", async () => {
    const subject = harness();
    const cancel = vi.fn();
    subject.tabs.get("tab-1")!.pendingContentFocus = {
      cancel, window: subject.windows.get("window-1")!, windowGeneration: 3,
      topologyRevision: 7, lifecycleEpoch: 1, nativeGeneration: 1, attemptGeneration: undefined,
      role: subject.roles.get("role-1"), roleId: "role-1", ownerGeneration: 1
    };
    await applyChromiumRuntimeWindowsProjection({
      ...subject.input, projections: [projection("window-1", [])]
    });
    expect(subject.windows.get("window-1")!.tabIds).toEqual([]);
    expect(subject.tabs.has("tab-1")).toBe(true);
    expect(subject.roles.has("role-1")).toBe(true);
    expect(subject.setVisible).toHaveBeenCalledWith("role-1", 1, false);
    expect(subject.setVisible).not.toHaveBeenCalledWith("role-2", expect.anything(), expect.anything());
    expect(subject.windows.get("window-2")!.topologyRevision).toBe(7);
    expect(subject.windows.get("window-2")!.tabIds).toEqual(["tab-2"]);
    expect(cancel).toHaveBeenCalledOnce();
    expect(subject.firstHost.close).not.toHaveBeenCalled();
  });

  it("reapplies nothing to a surface that already has its projected state", async () => {
    const subject = harness();
    await applyChromiumRuntimeWindowsProjection({
      ...subject.input, projections: [projection("window-1", ["tab-1"], "tab-1")]
    });
    expect(subject.setZoomFactor).not.toHaveBeenCalled();
    expect(subject.setBounds).not.toHaveBeenCalled();
    expect(subject.setVisible).not.toHaveBeenCalled();
    await applyChromiumRuntimeWindowsProjection({
      ...subject.input, projections: [projection("window-1", ["tab-1"], undefined)]
    });
    expect(subject.setVisible).toHaveBeenCalledWith("role-1", 1, false);
    expect(subject.setBounds).not.toHaveBeenCalled();
  });

  it("resolves every projected tab layout together", async () => {
    const subject = harness();
    const resolveLayout = subject.input.ports.layout.resolveWorkspaceLayout!;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started: string[] = [];
    vi.mocked(resolveLayout).mockImplementation(async (tab) => {
      started.push(tab.tabId);
      await gate;
      return { contentBounds: { x: 0, y: 0, width: 900, height: 600 }, dividers: [], visible: true,
        roles: new Map([[tab.tabId === "tab-1" ? "role-1" : "role-2",
          { x: 0, y: 0, width: 900, height: 600 }]]) };
    });
    const projected = applyChromiumRuntimeWindowsProjection({
      ...subject.input, projections: [
        projection("window-1", ["tab-1"], "tab-1"), projection("window-2", ["tab-2"], "tab-2")
      ]
    });
    await vi.waitFor(() => expect(started.length).toBeGreaterThan(0));
    expect(started).toEqual(["tab-1", "tab-2"]);
    release();
    await projected;
  });

  it("retains admitted move targets outside a scoped projection", async () => {
    const subject = harness();
    subject.windows.get("window-2")!.hostTarget.persistedName = "Other window";
    await applyChromiumRuntimeWindowsProjection({
      ...subject.input, projections: [projection("window-1", ["tab-1"], "tab-1")]
    });
    expect(subject.firstHost.applyWindowsChromeProjection).toHaveBeenLastCalledWith(
      expect.objectContaining({ moveTargets: [{ name: "Other window", windowGeneration: 3, windowId: "window-2" }] })
    );
    expect(subject.windows.get("window-2")!.host.applyWindowsChromeProjection).not.toHaveBeenCalled();
  });

  it.each(["unregistered", "destroyed"])("omits a %s move target", async state => {
    const subject = harness();
    if (state === "unregistered") subject.windows.get("window-2")!.windowGeneration = 0;
    else subject.windows.get("window-2")!.host.isDestroyed = () => true;
    await applyChromiumRuntimeWindowsProjection({
      ...subject.input, projections: [projection("window-1", ["tab-1"], "tab-1")]
    });
    expect(subject.firstHost.applyWindowsChromeProjection).toHaveBeenLastCalledWith(
      expect.objectContaining({ moveTargets: [] })
    );
  });

  it("rejects removal without a new revision and moves without their source window", async () => {
    const subject = harness();
    await expect(applyChromiumRuntimeWindowsProjection({
      ...subject.input, projections: [{ ...projection("window-1", []), topologyRevision: 7 }]
    })).rejects.toMatchObject({ code: "ELECTRON_CHROMIUM_WINDOWS_PROJECTION_STALE" });
    await expect(applyChromiumRuntimeWindowsProjection({
      ...subject.input, projections: [projection("window-2", ["tab-2", "tab-1"], "tab-1")]
    })).rejects.toMatchObject({ code: "ELECTRON_CHROMIUM_WINDOWS_PROJECTION_INCOMPLETE" });
    expect(subject.setVisible).not.toHaveBeenCalled();
  });

  it("accepts one authoritative Web-only slot and rejects an empty workspace", async () => {
    const subject = harness();
    subject.roles.clear();
    subject.tabs.delete("tab-2");
    subject.windows.delete("window-2");
    const rect = { x: 0, y: 0, width: 1, height: 1 };
    const web = { lastUrl: "https://example.test/" };
    const tab = subject.tabs.get("tab-1")!;
    tab.specification = {
      tabId: "tab-1", workspaceId: "workspace-1", workspaceTemplate: "single",
      workspaceSlots: [{ id: "slot-1", web, rect }],
      slots: [{ slotId: "slot-1", role: { id: "web-slot-1" }, web, rect }],
      roles: []
    } as unknown as EmbeddedTabEffectRecord;
    const projected = {
      ...projection("window-1", ["tab-1"], "tab-1"),
      workspaceTabs: [{
        tabId: "tab-1",
        workspaceSlots: [{ id: "slot-1", web, rect }],
        workspaceAppearance: { background: "material" as const, gap: 16 as const }
      }]
    };
    await applyChromiumRuntimeWindowsProjection({ ...subject.input, projections: [projected] });
    expect(tab.specification.workspaceSlots).toEqual([{ id: "slot-1", web, rect }]);
    expect(tab.specification.workspaceAppearance).toEqual({
      background: "material",
      gap: 16
    });
    expect(tab.specification.roles).toEqual([]);
    expect(subject.firstHost.applyWindowsChromeProjection).toHaveBeenCalled();
    projected.topologyRevision += 1;
    projected.workspaceTabs[0]!.workspaceSlots = [];
    await expect(applyChromiumRuntimeWindowsProjection({
      ...subject.input, projections: [projected]
    })).rejects.toMatchObject({ code: "ELECTRON_CHROMIUM_WINDOWS_WORKSPACE_PROJECTION_INVALID" });
  });

  it("keeps authoritative empty workspace slots without native surfaces", async () => {
    const subject = harness();
    subject.tabs.delete("tab-2");
    subject.windows.delete("window-2");
    const left = { x: 0, y: 0, width: 0.5, height: 1 };
    const right = { x: 0.5, y: 0, width: 0.5, height: 1 };
    const tab = subject.tabs.get("tab-1")!;
    tab.specification = {
      tabId: "tab-1", workspaceId: "workspace-1", workspaceTemplate: "two_columns",
      workspaceSlots: [{ id: "slot-1", roleId: "role-1", rect: left }, { id: "slot-2", rect: right }],
      slots: [{ slotId: "slot-1", role: { id: "role-1" }, rect: left }],
      roles: [{ role: { id: "role-1" }, rect: left }]
    } as unknown as EmbeddedTabEffectRecord;
    const movedLeft = { ...left, width: 0.6 };
    const movedRight = { ...right, x: 0.6, width: 0.4 };
    const projected = {
      ...projection("window-1", ["tab-1"], "tab-1"),
      workspaceTabs: [{
        tabId: "tab-1",
        workspaceSlots: [
          { id: "slot-1", roleId: "role-1", rect: movedLeft },
          { id: "slot-2", rect: movedRight }
        ],
        workspaceAppearance: { background: "black" as const, gap: 8 as const }
      }]
    };
    await applyChromiumRuntimeWindowsProjection({ ...subject.input, projections: [projected] });
    expect(tab.specification.workspaceSlots).toEqual([
      { id: "slot-1", roleId: "role-1", rect: movedLeft },
      { id: "slot-2", rect: movedRight }
    ]);
    expect(tab.specification.slots).toEqual([
      { slotId: "slot-1", role: { id: "role-1" }, rect: movedLeft }
    ]);
    expect(tab.specification.roles).toEqual([{ role: { id: "role-1" }, rect: movedLeft }]);

    projected.topologyRevision += 1;
    projected.workspaceTabs[0]!.workspaceSlots[1] = {
      id: "slot-2", roleId: "role-9", rect: movedRight
    };
    await expect(applyChromiumRuntimeWindowsProjection({
      ...subject.input, projections: [projected]
    })).rejects.toMatchObject({
      code: "ELECTRON_CHROMIUM_WINDOWS_WORKSPACE_PROJECTION_INCOMPLETE"
    });
  });

  it("applies one exact cross-window move and commits ownership after reparent", async () => {
    const destinationLayoutTargets: string[] = [];
    const subject = harness();
    const resolveLayout = subject.input.ports.layout.resolveWorkspaceLayout!;
    subject.input.ports.layout.resolveWorkspaceLayout = async (specification, nativeHost) => {
      expect(specification.target.windowId).toBe(nativeHost.logicalWindowId);
      destinationLayoutTargets.push(specification.target.windowId);
      return resolveLayout(specification, nativeHost);
    };
    await expect(applyChromiumRuntimeWindowsProjection({
      ...subject.input,
      projections: [
        projection("window-1", []),
        projection("window-2", ["tab-2", "tab-1"], "tab-1")
      ]
    })).resolves.toEqual(["window-1", "window-2"]);

    expect(destinationLayoutTargets).toEqual(["window-2", "window-2"]);
    expect(subject.tabs.get("tab-1")!.specification.target).toEqual(
      subject.windows.get("window-2")!.hostTarget
    );
    expect(subject.reparentRole).toHaveBeenCalledWith(
      "role-1", 1, subject.windows.get("window-2")!.host
    );
    expect(subject.setZoomFactor).toHaveBeenCalledWith("role-1", 1, 1.5);
    expect(subject.tabs.get("tab-1")!.windowId).toBe("window-2");
    expect(subject.roles.get("role-1")!.windowId).toBe("window-2");
    expect(subject.windows.get("window-1")!.tabIds).toEqual([]);
    expect(subject.windows.get("window-2")!.tabIds).toEqual(["tab-2", "tab-1"]);
  });

  it("rejects stale and duplicate projections before native reparent", async () => {
    const subject = harness();
    await expect(applyChromiumRuntimeWindowsProjection({
      ...subject.input,
      projections: [
        { ...projection("window-1", ["tab-1"], "tab-1"), windowGeneration: 2 },
        projection("window-2", ["tab-2"], "tab-2")
      ]
    })).rejects.toMatchObject({ code: "ELECTRON_CHROMIUM_WINDOWS_PROJECTION_STALE" });
    await expect(applyChromiumRuntimeWindowsProjection({
      ...subject.input,
      projections: [
        projection("window-1", ["tab-1"], "tab-1"),
        projection("window-2", ["tab-2", "tab-1"], "tab-2")
      ]
    })).rejects.toMatchObject({ code: "ELECTRON_CHROMIUM_WINDOWS_PROJECTION_TAB_INVALID" });
    expect(subject.reparentRole).not.toHaveBeenCalled();
  });

  it("rejects a missing or forged Core activation-phase projection", async () => {
    const subject = harness();
    for (const tabPhases of [
      [],
      [{ phase: "ready" as const, tabId: "missing-tab" }]
    ]) {
      await expect(applyChromiumRuntimeWindowsProjection({
        ...subject.input,
        projections: [
          { ...projection("window-1", ["tab-1"], "tab-1"), tabPhases },
          projection("window-2", ["tab-2"], "tab-2")
        ]
      })).rejects.toMatchObject({
        code: "ELECTRON_CHROMIUM_WINDOWS_PROJECTION_SELECTION_INVALID"
      });
    }
  });

  it("supports an all-hidden last tab without inventing an active owner", async () => {
    const subject = harness();
    await applyChromiumRuntimeWindowsProjection({
      ...subject.input,
      projections: [
        projection("window-1", ["tab-1"], undefined, ["tab-1"]),
        projection("window-2", ["tab-2"], "tab-2")
      ]
    });
    expect(subject.windows.get("window-1")!.activeTabId).toBe("");
    expect(subject.windows.get("window-1")!.hiddenTabIds).toEqual(new Set(["tab-1"]));
    expect(subject.setVisible).toHaveBeenCalledWith("role-1", 1, false);
  });

  it("never applies the generic Windows projector to retained AppKit hosts", async () => {
    const subject = harness(true);
    await expect(applyChromiumRuntimeWindowsProjection({
      ...subject.input,
      projections: [
        projection("window-1", []),
        projection("window-2", ["tab-2", "tab-1"], "tab-1")
      ]
    })).resolves.toEqual([]);
    expect(subject.reparentRole).not.toHaveBeenCalled();
    expect(subject.tabs.get("tab-1")!.windowId).toBe("window-1");
  });

  it("compensates a partial move and quarantines if rollback is unknown", async () => {
    const subject = harness();
    subject.reparentRole
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("source host rejected rollback"));
    subject.setBounds.mockImplementationOnce(() => {
      throw new Error("native bounds result unknown");
    });
    await expect(applyChromiumRuntimeWindowsProjection({
      ...subject.input,
      projections: [
        projection("window-1", []),
        projection("window-2", ["tab-2", "tab-1"], "tab-1")
      ]
    })).rejects.toMatchObject({
      code: "ELECTRON_CHROMIUM_WINDOWS_PROJECTION_COMPENSATION_FAILED"
    });
    expect(subject.quarantineWindows).toHaveBeenCalledWith(["window-1", "window-2"]);
    expect(subject.tabs.get("tab-1")!.windowId).toBe("window-1");
  });

  it("quarantines when exact zoom rollback after a partial move is unknown", async () => {
    const subject = harness();
    subject.setZoomFactor
      .mockImplementationOnce(() => undefined)
      .mockImplementationOnce(() => {
        throw new Error("native zoom rollback readback failed");
      });
    subject.setBounds.mockImplementationOnce(() => {
      throw new Error("native bounds result unknown");
    });
    await expect(applyChromiumRuntimeWindowsProjection({
      ...subject.input,
      projections: [
        projection("window-1", []),
        projection("window-2", ["tab-2", "tab-1"], "tab-1")
      ]
    })).rejects.toMatchObject({
      code: "ELECTRON_CHROMIUM_WINDOWS_PROJECTION_COMPENSATION_FAILED"
    });
    expect(subject.quarantineWindows).toHaveBeenCalledWith(["window-1", "window-2"]);
  });

  it.each(["topology", "native-relayout"])("shares one viewport across active and inactive tabs during %s", async (mode) => {
    const subject = harness();
    subject.roles.clear();
    subject.windows.delete("window-2");
    const rect = { x: 0, y: 0, width: 1, height: 1 };
    const web = { lastUrl: "https://example.test/" };
    const tab = subject.tabs.get("tab-1")!;
    tab.specification = {
      tabId: "tab-1", workspaceId: "workspace-1", workspaceTemplate: "single",
      attemptGeneration: "attempt-1",
      workspaceSlots: [{ id: "slot-1", web, rect }],
      slots: [{ slotId: "slot-1", role: { id: "web-slot-1" }, web, rect }],
      roles: []
    } as unknown as EmbeddedTabEffectRecord;
    subject.tabs.set("tab-2", { ...tab, specification: { ...tab.specification, tabId: "tab-2" } });
    let relayout: (() => Promise<void>) | undefined;
    subject.firstHost.bindRuntimeWindowLayout = observer => { relayout = observer; };
    subject.firstHost.applyWindowsChromeLayoutProjection = vi.fn(async () => undefined);

    // A native border event arrives while the first tab's Core layout awaits.
    // The inactive tab must not sample that newer size into the same projection.
    let width = 900;
    subject.firstHost.getContentBounds = () => ({ x: 0, y: 0, width, height: 600 });
    subject.input.ports.layout.resolveWorkspaceLayout = async (_tab, nativeHost, sampled) => {
      const contentBounds = sampled ?? nativeHost.getContentBounds();
      await Promise.resolve();
      width += 80;
      return {
        contentBounds,
        dividers: [{
          axis: "vertical" as const,
          bounds: { x: contentBounds.width - 1, y: 0, width: 1, height: 600 },
          index: 0
        }],
        roles: new Map([["web-slot-1", contentBounds]]),
        visible: true
      };
    };

    await applyChromiumRuntimeWindowsProjection({
      ...subject.input,
      projections: [{
        ...projection("window-1", ["tab-1", "tab-2"], "tab-1"),
        workspaceTabs: ["tab-1", "tab-2"].map(tabId => ({
          tabId,
          workspaceSlots: [{ id: "slot-1", web, rect }],
          workspaceAppearance: { background: "material" as const, gap: 16 as const }
        }))
      }]
    });

    if (mode === "native-relayout") {
      width = 900;
      await relayout!();
    }
    const applied = mode === "topology"
      ? vi.mocked(subject.firstHost.applyWindowsChromeProjection!).mock.calls.at(-1)![0]
      : vi.mocked(subject.firstHost.applyWindowsChromeLayoutProjection!).mock.calls.at(-1)![0];
    expect(applied.contentBounds.width).toBe(900);
    expect(applied.workspaceDividers).toHaveLength(2);
    for (const divider of applied.workspaceDividers) {
      expect(divider.bounds.x + divider.bounds.width)
        .toBeLessThanOrEqual(applied.contentBounds.x + applied.contentBounds.width);
      expect(divider.bounds.y + divider.bounds.height)
        .toBeLessThanOrEqual(applied.contentBounds.y + applied.contentBounds.height);
    }
    expect(subject.quarantineWindows).not.toHaveBeenCalled();
  });
});
