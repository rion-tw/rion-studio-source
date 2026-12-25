import {
  CHROMIUM_PAGE_PROCESS_GONE_ERROR,
  type ChromiumRoleActiveMainFrameFailurePort
} from "./chromiumRoleNavigationFailureReporter";

interface ChromiumRolePageHealthRecord {
  readonly roleId: string;
  readonly generation: number;
  readonly tabId: string;
  readonly contents: { getURL: () => string };
  readonly navigation: { pageFailed: (errorCode: number) => boolean };
  activeMainFrameFailureReported: boolean;
  pageUnresponsive: boolean;
}

/** Reports the end of an active page's process once per document. */
export function reportChromiumRolePageProcessGone(
  record: ChromiumRolePageHealthRecord,
  failures: ChromiumRoleActiveMainFrameFailurePort | null | undefined
): void {
  if (record.activeMainFrameFailureReported) return;
  record.activeMainFrameFailureReported = true;
  record.pageUnresponsive = false;
  if (record.navigation.pageFailed(CHROMIUM_PAGE_PROCESS_GONE_ERROR)) return;
  failures?.report(Object.freeze({
    errorCode: CHROMIUM_PAGE_PROCESS_GONE_ERROR,
    reason: "surface.process-gone" as const,
    roleId: record.roleId,
    surfaceGeneration: record.generation,
    tabId: record.tabId,
    validatedUrl: record.contents.getURL()
  }));
}

export function reportChromiumRolePageResponsiveness(
  record: ChromiumRolePageHealthRecord,
  failures: ChromiumRoleActiveMainFrameFailurePort | null | undefined,
  unresponsive: boolean
): void {
  if (record.pageUnresponsive === unresponsive) return;
  record.pageUnresponsive = unresponsive;
  failures?.reportPageHealth?.(Object.freeze({
    roleId: record.roleId,
    surfaceGeneration: record.generation,
    tabId: record.tabId,
    unresponsive
  }));
}
