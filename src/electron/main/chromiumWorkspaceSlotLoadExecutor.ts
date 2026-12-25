import type { CoreEffectRequest, EmbeddedRoleLoadEffectRecord, WorkspaceSlotLoadRecord } from "../../shared/generated";
import type { ChromiumRuntimeTabRecord, ChromiumRuntimeWindowRecord } from "./chromiumRuntimeAppKitProjection";
import type { ChromiumRuntimeEffectExecutorInput } from "./chromiumRuntimeEffectPorts";
import { coreEffectEventContinuation, type CoreEffectEventContinuation } from "./coreEffectContinuation";
import { runtimeError } from "./chromiumRuntimeEffectExecutorSupport";
import { projectWorkspaceSlotLoads } from "./chromiumWorkspaceSlotLoading";

import { normalizeRionBridgeError } from "../ipc/errors";
import { recordRuntimeTransition } from "./runtimeOperationJournal";

interface WorkspaceSlotExecutorInput {
  ports: ChromiumRuntimeEffectExecutorInput;
  tabs: Map<string, ChromiumRuntimeTabRecord>;
  windowForTab: (tab: ChromiumRuntimeTabRecord) => ChromiumRuntimeWindowRecord;
  roleGenerations: Map<string, number>;
  webGenerations: Map<string, number>;
  retiredLoads: Set<string>;
  loadRoles: (tabId: string, roles: EmbeddedRoleLoadEffectRecord[], signal: AbortSignal) => Promise<CoreEffectEventContinuation<void>>;
  loadWebSurfaces: (effect: CoreEffectRequest, action: Extract<CoreEffectRequest["action"], { type: "embeddedLoadWebSurfaces" }>, signal: AbortSignal) => Promise<CoreEffectEventContinuation<void>>;
}

export async function loadChromiumWorkspaceSlots(
  input: WorkspaceSlotExecutorInput, effect: CoreEffectRequest,
  plan: Extract<CoreEffectRequest["action"], { type: "embeddedLoadWorkspaceSlots" }>,
  signal?: AbortSignal, retry?: WorkspaceSlotLoadRecord
): Promise<CoreEffectEventContinuation<void>> {
    const tabId = retry?.tabId ?? effect.target.handleId;
    const tab = input.tabs.get(tabId);
    const port = input.ports.workspaceSlotLoading;
    if (!tab || !port || plan.tabId !== tabId || plan.attemptGeneration !== tab.specification.attemptGeneration) {
      throw runtimeError("WORKSPACE_SLOT_LOAD_UNAVAILABLE", "The exact workspace slot load channel is unavailable.");
    }
    tab.workspaceLoadPlan = plan;
    tab.slotRetry = port.retry;
    tab.slotLoads ??= new Map();
    const window = input.windowForTab(tab);
    window.host.bindWorkspaceSlotRetry?.((record) => port.retry(record));
    const cancellation = new AbortController();
    const loadSignal = signal ? AbortSignal.any([signal, cancellation.signal]) : cancellation.signal;
    const descriptors = [
      ...plan.roles.map((role) => ({ id: role.roleId, kind: "role" as const, role })),
      ...plan.surfaces.map((web) => ({ id: web.surfaceId, kind: "web" as const, web }))
    ].filter((descriptor) => !retry || descriptor.id === retry.surfaceId);
    if (retry && descriptors.length !== 1) throw runtimeError("WORKSPACE_SLOT_RETRY_STALE", "The slot descriptor changed before retry.");
    // Admission returns a continuation before any native completion reports to Core.
    const completion = Promise.resolve().then(async () => {
      const runs = descriptors.map(async (descriptor) => {
        const slot = tab.specification.slots.find((item) => item.role.id === descriptor.id);
        if (!slot) throw runtimeError("WORKSPACE_SLOT_LOAD_STALE", "The slot no longer belongs to this workspace.");
        let record = retry ?? await port.report({
          tabId, slotId: slot.slotId, surfaceId: descriptor.id,
          windowId: tab.windowId, windowGeneration: window.windowGeneration,
          attemptGeneration: tab.specification.attemptGeneration!,
          loadId: tab.specification.attemptGeneration!, ownerGeneration: slot.owner?.generation ?? 0,
          surfaceGeneration: 0, revision: 0, phase: "loading", retryable: false
        });
        if (!record || loadSignal.aborted || input.tabs.get(tabId) !== tab) return;
        tab.slotLoads!.set(slot.slotId, record);
        const loadingWindow = input.windowForTab(tab);
        const loadingBounds = await input.ports.layout.resolveRoleBounds(tab.specification, loadingWindow.host);
        if (loadSignal.aborted || input.tabs.get(tabId) !== tab) return;
        // A committed move already projected this loading slot onto its new host.
        if (input.windowForTab(tab) === loadingWindow) projectWorkspaceSlotLoads(tab, loadingWindow, loadingBounds);
        let phase: "ready" | "failed" = "ready";
        let retryable = false;
        let errorCode: string | undefined;
        const generations = descriptor.kind === "role" ? input.roleGenerations : input.webGenerations;
        const before = generations.get(descriptor.id) ?? 0;
        try {
          const continuation = descriptor.kind === "role"
            ? await input.loadRoles(tabId, [descriptor.role], loadSignal)
            : await input.loadWebSurfaces(effect, {
              type: "embeddedLoadWebSurfaces", tabId,
              attemptGeneration: tab.specification.attemptGeneration!,
              profile: plan.profile!, surfaces: [descriptor.web]
            }, loadSignal);
          await continuation.completion;
        } catch (error) {
          if (loadSignal.aborted) throw error;
          phase = "failed";
          errorCode = normalizeRionBridgeError(error, "WORKSPACE_SLOT_LOAD_FAILED").code;
          const generation = generations.get(descriptor.id) ?? 0;
          retryable = generation === before || input.retiredLoads.delete(`${descriptor.kind}:${descriptor.id}:${generation}`);
        }
        if (loadSignal.aborted || input.tabs.get(tabId) !== tab) return;
        const ownerWindow = input.windowForTab(tab);
        record = await port.report({ ...record, phase, retryable,
          windowId: tab.windowId, windowGeneration: ownerWindow.windowGeneration,
          surfaceGeneration: generations.get(descriptor.id) ?? 0 });
        if (!record || loadSignal.aborted || input.tabs.get(tabId) !== tab) return;
        recordRuntimeTransition({
          operationId: effect.operationId, effectId: effect.effectId,
          action: "workspace-slot-load", targetKind: descriptor.kind, targetId: descriptor.id,
          stage: record.phase, ...(errorCode ? { errorCode } : {}),
          fences: { tabId, slotId: slot.slotId, windowId: record.windowId,
            attemptGeneration: record.attemptGeneration, loadId: record.loadId,
            surfaceGeneration: record.surfaceGeneration, revision: record.revision,
            retryable: record.retryable ? 1 : 0 }
        });
        tab.slotLoads!.set(slot.slotId, record);
        const currentWindow = input.windowForTab(tab);
        const currentBounds = await input.ports.layout.resolveRoleBounds(tab.specification, currentWindow.host);
        if (loadSignal.aborted || input.tabs.get(tabId) !== tab || input.windowForTab(tab) !== currentWindow) return;
        projectWorkspaceSlotLoads(tab, currentWindow, currentBounds);
        if (record.phase === "ready") {
          const visible = currentWindow.activeTabId === tabId && currentWindow.host.isVisible();
          const latestBounds = currentBounds.get(descriptor.id);
          if (!latestBounds) throw runtimeError("WORKSPACE_SLOT_LAYOUT_MISSING", "The ready slot has no current geometry.");
          const surfaces = descriptor.kind === "role" ? input.ports.surfaces : input.ports.webSurfaces;
          surfaces.setBounds(descriptor.id, record.surfaceGeneration, latestBounds);
          surfaces.setVisible(descriptor.id, record.surfaceGeneration, visible);
          currentWindow.host.releaseAppKitSurfaceAttachment?.(tabId);
        }
      });
      const outcomes = await Promise.allSettled(runs);
      const failure = outcomes.find((outcome) => outcome.status === "rejected");
      if (failure?.status === "rejected") throw failure.reason;
      if (loadSignal.aborted) throw runtimeError("WORKSPACE_SLOT_LOAD_CANCELLED", "Workspace loading was cancelled.");
    });
    return coreEffectEventContinuation(completion, () => cancellation.abort());
}
