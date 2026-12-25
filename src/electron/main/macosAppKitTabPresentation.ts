import type { AppKitRuntimeTabProjectionRecord } from "../../shared/generated";
import { runtimeTabStripLabels } from "../../shared/runtimeTabStripLabels";
import type { ChromiumRuntimeTabAudioReader } from "./chromiumRuntimeHostPorts";
import { fail } from "./macosAppKitRuntimeHostSupport";
import type { MacosAppKitRuntimeHostRecord } from "./macosAppKitRuntimeHostRecord";
import type { RawAppKitTabStripLabels, RawNativeAppKitRuntimeHost } from
  "./macosAppKitRuntimePorts";
import { readWorkspaceWebLanguage } from "./workspaceStartPage";

type TabRecord = Pick<MacosAppKitRuntimeHostRecord,
  "controller" | "identity" | "nativeProjectionRevision" | "nativeTabPresentation" |
  "projectedActiveTabId" | "projectedTabs" | "tabStateRevision">;

function nativeTabStripLabels(): RawAppKitTabStripLabels {
  const labels = runtimeTabStripLabels(readWorkspaceWebLanguage());
  return {
    closeTab: labels.closeTab,
    openLauncher: labels.openLauncher,
    playingAudio: labels.playingAudio,
    scrollLeft: labels.scrollLeft,
    scrollRight: labels.scrollRight,
    statusActivating: labels.statusActivating,
    statusDegraded: labels.statusDegraded,
    statusFailed: labels.statusFailed,
    tabMuted: labels.tabMuted
  };
}

function nativeTab(tab: AppKitRuntimeTabProjectionRecord, readAudio: ChromiumRuntimeTabAudioReader) {
  // The executor owns the live audio of every tab it has created. Until then a
  // tab has no surface to hear, and Core's projection carries its mute state.
  const audio = readAudio(tab.tabId);
  return {
    tabId: tab.tabId,
    name: tab.name,
    phase: tab.phase,
    tabType: tab.tabType,
    ...(tab.workspaceTemplate === undefined ? {} : { workspaceTemplate: tab.workspaceTemplate }),
    audible: audio?.audible ?? false,
    audioMuted: audio?.audioMuted ?? tab.audioMuted
  };
}

function nativePresentation(record: TabRecord, readAudio: ChromiumRuntimeTabAudioReader) {
  return {
    tabs: [...record.projectedTabs.values()].map((tab) => nativeTab(tab, readAudio)),
    labels: nativeTabStripLabels(),
    activeTabId: record.projectedActiveTabId
  };
}

function nextNativeRevision(record: TabRecord): number {
  const revision = record.nativeProjectionRevision + 1;
  if (!Number.isSafeInteger(revision)) {
    fail(
      "ELECTRON_MACOS_APPKIT_PROJECTION_REVISION_EXHAUSTED",
      "The native AppKit projection revision is exhausted."
    );
  }
  return revision;
}

function requireReceipt(
  receipt: ReturnType<RawNativeAppKitRuntimeHost["applyTabProjection"]>,
  revision: number,
  presentation: ReturnType<typeof nativePresentation>
): void {
  if (
    receipt.projectionRevision !== String(revision) ||
    receipt.tabCount !== presentation.tabs.length ||
    receipt.activeTabId !== presentation.activeTabId
  ) {
    fail(
      "ELECTRON_MACOS_APPKIT_PROJECTION_RECEIPT_INVALID",
      "The native AppKit controller returned a mismatched projection receipt."
    );
  }
}

/** Commits the projected tabs with the labels and audio their owners hold right now. */
export function commitMacosAppKitTabProjection(
  record: TabRecord,
  controller: RawNativeAppKitRuntimeHost,
  readAudio: ChromiumRuntimeTabAudioReader
): void {
  const revision = nextNativeRevision(record);
  record.nativeProjectionRevision = revision;
  const presentation = nativePresentation(record, readAudio);
  requireReceipt(controller.applyTabProjection(
    record.identity,
    String(revision),
    presentation.tabs,
    presentation.labels,
    presentation.activeTabId
  ), revision, presentation);
  record.nativeTabPresentation = JSON.stringify(presentation);
}

/**
 * Shows labels or audio that moved since the last verified commit. A rejected
 * update leaves the native strip as it was, so the next event compares again.
 */
export function refreshMacosAppKitTabMetadata(
  record: TabRecord,
  controller: RawNativeAppKitRuntimeHost,
  readAudio: ChromiumRuntimeTabAudioReader
): void {
  const presentation = nativePresentation(record, readAudio);
  const shown = JSON.stringify(presentation);
  if (shown === record.nativeTabPresentation) return;
  const revision = nextNativeRevision(record);
  requireReceipt(controller.applyTabMetadata(
    record.identity,
    String(revision),
    presentation.tabs.map(({ tabId, audible, audioMuted }) => ({ tabId, audible, audioMuted })),
    presentation.labels
  ), revision, presentation);
  record.nativeProjectionRevision = revision;
  record.nativeTabPresentation = shown;
}

/** Captures the verified native strip so a failed commit can return to it. */
export function captureMacosAppKitTabProjection(record: TabRecord): () => boolean {
  const { nativeProjectionRevision, projectedActiveTabId, tabStateRevision } = record;
  const tabCount = record.projectedTabs.size;
  return () => {
    try {
      const receipt = record.controller?.restoreLastVerifiedTabProjection?.(record.identity);
      if (
        receipt?.projectionRevision !== String(nativeProjectionRevision) ||
        receipt.tabCount !== tabCount || receipt.activeTabId !== projectedActiveTabId
      ) return false;
    } catch {
      return false;
    }
    record.nativeProjectionRevision = nativeProjectionRevision;
    record.tabStateRevision = tabStateRevision;
    return true;
  };
}
