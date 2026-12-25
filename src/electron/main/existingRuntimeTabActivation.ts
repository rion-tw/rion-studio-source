import { randomUUID } from "node:crypto";

import { RionBridgeError } from "../ipc/errors";
import type { ElectronCoreCommandPort } from "./coreApiDispatcher";
import type { MacosAppKitRuntimeHostFactoryPort } from "./chromiumRuntimeHostFactory";
import type { MacosAppKitRendererActionPort } from "./macosAppKitRuntimeEventBridge";

interface ExistingRuntimeTabFence {
  readonly hidden: boolean;
  readonly tabId: string;
  readonly topologyRevision: number;
  readonly windowGeneration: number;
  readonly windowId: string;
}

/** Selects an already open launch source through its platform's native owner. */
export function createExistingRuntimeTabActivation(
  core: ElectronCoreCommandPort,
  appKit?: Readonly<{
    events: MacosAppKitRendererActionPort;
    factory: MacosAppKitRuntimeHostFactoryPort;
  }>
): (fence: ExistingRuntimeTabFence) => Promise<void> {
  return async (fence) => {
    if (appKit) {
      const hosts = appKit.factory.captureHostObservations([
        fence.windowId
      ]);
      const receipt = fence.hidden
        ? await appKit.events.setTabHidden(
            hosts,
            fence.tabId,
            false
          )
        : await appKit.events.activateTab(hosts, fence.tabId);
      if (
        !receipt.topologyCommitted || !receipt.nativeApplied ||
        receipt.windowGeneration !== fence.windowGeneration ||
        receipt.topologyRevision <= fence.topologyRevision
      ) {
        throw new RionBridgeError({
          code: "ELECTRON_MACOS_APPKIT_EXISTING_TAB_ACTIVATION_STALE",
          message: "The existing launch source did not commit its exact AppKit projection."
        });
      }
      return;
    }
    const operationId = randomUUID();
    const summary = fence.hidden
      ? await core.invoke({
          type: "embeddedTabHide",
          operationId,
          tabId: fence.tabId,
          windowId: fence.windowId,
          windowGeneration: fence.windowGeneration,
          topologyRevision: fence.topologyRevision,
          hidden: false
        })
      : await core.invoke({
          type: "embeddedTabActivate",
          operationId,
          tabId: fence.tabId,
          windowId: fence.windowId,
          windowGeneration: fence.windowGeneration,
          topologyRevision: fence.topologyRevision
        });
    if (
      summary.status !== "applied" ||
      summary.windowId !== fence.windowId ||
      summary.tabId !== fence.tabId ||
      summary.windowGeneration !== fence.windowGeneration ||
      summary.topologyRevision === undefined ||
      summary.topologyRevision <= fence.topologyRevision
    ) {
      throw new RionBridgeError({
        code: "ELECTRON_WINDOWS_EXISTING_TAB_ACTIVATION_STALE",
        message: "The existing launch source did not commit its exact Windows projection."
      });
    }
  };
}
