import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppLanguage } from "../src/shared/types";
import type { ChromiumRuntimeTabAudioState } from
  "../src/electron/main/chromiumRuntimeHostPorts";
import { ChromiumPlatformRuntimeHostFactory } from
  "../src/electron/main/chromiumRuntimeHostFactory";
import { updateWorkspaceStartAppearance } from "../src/electron/main/workspaceStartPage";
import { Fixture, tab, target } from "./support/macosAppKitRuntimeHostFactoryFixtures";

const locales: ReadonlyArray<readonly [AppLanguage, string, string]> = [
  ["en", "Open role or workspace", "Tab muted"],
  ["zh-TW", "開啟角色或工作區", "分頁已靜音"],
  ["zh-CN", "打开角色或工作区", "标签页已静音"],
  ["ja", "ロールまたはワークスペースを開く", "タブはミュート中"]
];

async function hostSubject() {
  const fixture = new Fixture();
  const audio = new Map<string, ChromiumRuntimeTabAudioState>();
  // Production reaches AppKit through the platform factory; so does this.
  const hosts = new ChromiumPlatformRuntimeHostFactory({
    platform: "darwin", appKit: fixture.factory
  });
  hosts.bindTabAudio((tabId) => audio.get(tabId) ?? null);
  const launchTarget = target();
  const host = await hosts.create(launchTarget, tab(launchTarget));
  const controller = fixture.addon.controllers[0]!;
  const count = (step: string) => fixture.order.filter((item) => item === step).length;
  const commits = () => count("controller-project");
  const updates = () => count("controller-metadata");
  const projection = (name: string, audioMuted = false) => ({
    identity: host.appKitIdentity!, adapterSequence: 1, windowGeneration: 1, topologyRevision: 2,
    logicalTabIds: ["tab-1"], hiddenTabIds: [], activeTabId: "tab-1", windowVisible: true,
    tabs: [{ tabId: "tab-1", name, phase: "ready" as const, tabType: "role" as const, audioMuted }],
    roles: [], webSurfaces: [], workspaceDividers: [],
    workspaceAppearance: { background: "material" as const, gap: 1 as const }
  });
  return { audio, commits, controller, fixture, host, projection, updates };
}

afterEach(() => updateWorkspaceStartAppearance({ language: "en" }));

describe("macOS AppKit tab presentation", () => {
  it.each(locales)("labels a new native strip in %s", async (language, openLauncher, tabMuted) => {
    updateWorkspaceStartAppearance({ language });
    const { controller } = await hostSubject();
    expect(controller.verifiedProjectionLabels).toMatchObject({ openLauncher, tabMuted });
    expect(Object.keys(controller.verifiedProjectionLabels!).sort()).toEqual([
      "closeTab", "openLauncher", "playingAudio", "scrollLeft", "scrollRight",
      "statusActivating", "statusDegraded", "statusFailed", "tabMuted"
    ]);
    expect(Object.values(controller.verifiedProjectionLabels!).every(Boolean)).toBe(true);
  });

  it("relabels a live strip on the acknowledged language event alone", async () => {
    const { commits, controller, fixture, host, updates } = await hostSubject();
    const committed = commits();
    for (const [language, openLauncher] of [...locales].reverse()) {
      const before = updates();
      updateWorkspaceStartAppearance({ language });
      expect(controller.verifiedProjectionLabels).toMatchObject({ openLauncher });
      expect(updates()).toBe(before + 1);
      updateWorkspaceStartAppearance({ language, theme: "dark" });
      expect(updates()).toBe(before + 1);
    }
    const closing = host.close();
    await vi.waitFor(() => expect(fixture.order).toContain("window-destroy-submitted"));
    fixture.windows[0]!.emit("closed");
    await closing;
    const before = updates();
    updateWorkspaceStartAppearance({ language: "ja" });
    expect(updates()).toBe(before);
    expect(commits()).toBe(committed);
    expect(fixture.onError).not.toHaveBeenCalled();
  });

  it("shows changed audio at the next revision without committing the tab order", async () => {
    const { audio, commits, controller, host, updates } = await hostSubject();
    expect(controller.verifiedProjectionTabs[0]).toMatchObject({ audible: false, audioMuted: false });
    const committed = commits();
    const revision = Number(controller.verifiedProjectionRevision);

    audio.set("tab-1", { audible: true, audioMuted: false });
    host.refreshAppKitTabAudio!();
    expect(controller.verifiedProjectionTabs[0]).toMatchObject({ audible: true, audioMuted: false });
    audio.set("tab-1", { audible: true, audioMuted: true });
    host.refreshAppKitTabAudio!();
    expect(controller.verifiedProjectionTabs[0]).toMatchObject({ audible: true, audioMuted: true });
    expect(Number(controller.verifiedProjectionRevision)).toBe(revision + 2);

    host.refreshAppKitTabAudio!();
    expect(updates()).toBe(2);
    expect(commits()).toBe(committed);
  });

  it("shows Core's mute state until the tab has a live owner", async () => {
    const { audio, controller, host, projection } = await hostSubject();
    host.prepareAppKitProjection!(projection("Role 1", true)).commit();
    expect(controller.verifiedProjectionTabs[0]).toMatchObject({ audible: false, audioMuted: true });
    audio.set("tab-1", { audible: false, audioMuted: false });
    host.refreshAppKitTabAudio!();
    expect(controller.verifiedProjectionTabs[0]).toMatchObject({ audioMuted: false });
  });

  it("keeps a prepared projection and its rollback current across an audio event", async () => {
    const { audio, controller, fixture, host, projection } = await hostSubject();
    const transaction = host.prepareAppKitProjection!(projection("Renamed"));
    audio.set("tab-1", { audible: true, audioMuted: false });
    host.refreshAppKitTabAudio!();
    expect(controller.verifiedProjectionTabs[0]).toMatchObject({ name: "Role 1", audible: true });

    transaction.commit();
    expect(controller.verifiedProjectionTabs[0]).toMatchObject({ name: "Renamed", audible: true });
    audio.set("tab-1", { audible: false, audioMuted: false });
    host.refreshAppKitTabAudio!();
    expect(controller.verifiedProjectionTabs[0]).toMatchObject({ name: "Renamed", audible: false });

    transaction.rollback();
    expect(transaction.requiresQuarantine()).toBe(false);
    expect(controller.verifiedProjectionTabs[0]).toMatchObject({ name: "Role 1", audible: false });
    expect(fixture.onError).not.toHaveBeenCalled();
  });

  it("reports rejected audio, keeps the verified strip, and shows it on the next event", async () => {
    const { audio, controller, fixture, host, projection } = await hostSubject();
    controller.metadataThrows = true;
    audio.set("tab-1", { audible: true, audioMuted: false });
    expect(() => host.refreshAppKitTabAudio!()).not.toThrow();
    expect(controller.verifiedProjectionTabs[0]).toMatchObject({ audible: false });
    expect(fixture.onError).toHaveBeenCalledWith(expect.objectContaining({
      code: "ELECTRON_MACOS_APPKIT_TAB_METADATA_FAILED"
    }));
    expect(fixture.order).not.toContain("controller-project-restore");

    controller.metadataThrows = false;
    host.refreshAppKitTabAudio!();
    expect(controller.verifiedProjectionTabs[0]).toMatchObject({ audible: true });
    expect(() => host.prepareAppKitProjection!(projection("Renamed")).commit()).not.toThrow();
    expect(controller.verifiedProjectionTabs[0]).toMatchObject({ name: "Renamed", audible: true });
  });
});
