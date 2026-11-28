import { RuntimeWindowProjectionFence, type RuntimeWindowProjectionProgress } from "./runtimeWindowProjectionFence";
import { forwardMacosRuntimeTabDrag } from "./macosRuntimeTabDrag";
import type { CoreEventStreamFailure } from "../core/coreAddonClient";
import { randomUUID } from "node:crypto";

import type {
  AppKitRuntimeEventActionRecord,
  AppKitRuntimeEventReceiptRecord,
  AppKitRuntimeEventRecord,
  AppKitRuntimeHostObservationRecord,
  AppKitWorkspaceAppearanceObservationReceiptRecord,
  BrowserWorkspaceDividerPointerPhase,
  BrowserWorkspaceDividerPointerRecord,
  CoreEffectRequest,
  CoreEvent,
  RuntimeTabStatusIdentityRecord
} from "../../shared/generated";
import { RionBridgeError, normalizeRionBridgeError } from "../ipc/errors";
import type { ElectronCoreCommandPort } from "./coreApiDispatcher";
import type {
  AppKitRuntimeActionEvent,
  AppKitRuntimeHostIdentity,
  AppKitRuntimeLayoutEvent
} from "./macosAppKitRuntimeHostFactory";
import { isExactWorkspaceDividerReceipt } from "./workspaceDividerReceipt";

type BridgeState = "open" | "draining" | "disposed";
type ModifierFocusAction = "modifierFocusNeutralized" | "modifierFocusReasserted";
type ModifierHandoffAction =
  | "modifierHandoffStarted"
  | "modifierHandoffCompleted"
  | "modifierHandoffAbandoned";

const MAX_MOMENTARY_MODIFIER_COUNT = 8;

interface AppKitCoreCommandPort extends ElectronCoreCommandPort {
  subscribeCoreEventStreamFailures?: (listener: (failure: CoreEventStreamFailure) => void) => () => void;
  subscribeCoreEvents: (listener: (event: CoreEvent) => void) => () => void;
}

export interface MacosAppKitRuntimeEventBridgeInput {
  readonly onTabDrag?: (input: import("./runtimeTabDragController").RuntimeTabDragInput) => void;
  readonly onDividerTerminal?: (identity: AppKitRuntimeHostIdentity, gestureId: string) => void;
  readonly core: AppKitCoreCommandPort;
  readonly preparePassiveEventDispatch?: (
    capturedHosts: readonly AppKitRuntimeHostObservationRecord[]
  ) => Promise<readonly AppKitRuntimeHostObservationRecord[]>;
  readonly onOpenTabMenu?: (
    event: Readonly<{
      hosts: readonly AppKitRuntimeHostObservationRecord[];
      identity: AppKitRuntimeHostIdentity;
      tabId: string;
    }>
  ) => Promise<void> | void;
  readonly onOpenLauncher?: (
    event: Readonly<{
      hosts: readonly AppKitRuntimeHostObservationRecord[];
      identity: AppKitRuntimeHostIdentity;
    }>
  ) => Promise<void> | void;
  readonly onRetryFailed?: (
    event: Readonly<{
      hosts: readonly AppKitRuntimeHostObservationRecord[];
      identity: AppKitRuntimeHostIdentity;
      statusIdentity: RuntimeTabStatusIdentityRecord;
      tabId: string;
    }>
  ) => Promise<void> | void;
  readonly onError: (error: ReturnType<typeof normalizeRionBridgeError>) => void;
}

export interface MacosAppKitRendererActionPort {
  captureWorkspaceAppearanceObservation: (
    hosts: readonly AppKitRuntimeHostObservationRecord[]
  ) => AppKitWorkspaceAppearanceObservationReceiptRecord;
  beginSavedWindowRestore: (windowId: string) => void;
  finishSavedWindowRestore: (windowId: string) => Promise<void>;
  abortSavedWindowRestore: (windowId: string) => void;
  settleCurrentEvents: () => Promise<number>;
  settleWindowEvents: (windowId: string) => Promise<boolean>;
  observeWindowEvents: (windowId: string) => RuntimeWindowProjectionProgress;
  activateTab: (
    hosts: readonly AppKitRuntimeHostObservationRecord[],
    tabId: string
  ) => Promise<AppKitRuntimeEventReceiptRecord>;
  closeWindow: (
    hosts: readonly AppKitRuntimeHostObservationRecord[]
  ) => Promise<AppKitRuntimeEventReceiptRecord>;
  moveTab: (
    hosts: readonly AppKitRuntimeHostObservationRecord[],
    input: Readonly<{
      sessionId: string;
      tabId: string;
      sourceWindowId: string;
      targetWindowId: string;
      beforeTabId?: string;
      orderedTabIds: readonly string[];
      refreshHosts?: boolean;
    }>
  ) => Promise<AppKitRuntimeEventReceiptRecord>;
  reorderTab: (
    hosts: readonly AppKitRuntimeHostObservationRecord[],
    tabId: string,
    beforeTabId?: string
  ) => Promise<AppKitRuntimeEventReceiptRecord>;
  setTabHidden: (
    hosts: readonly AppKitRuntimeHostObservationRecord[],
    tabId: string,
    hidden: boolean
  ) => Promise<AppKitRuntimeEventReceiptRecord>;
  setWindowVisibility: (
    hosts: readonly AppKitRuntimeHostObservationRecord[],
    visible: boolean
  ) => Promise<AppKitRuntimeEventReceiptRecord>;
  stopTab: (
    hosts: readonly AppKitRuntimeHostObservationRecord[],
    tabId: string,
    orderedTabIds: readonly string[]
  ) => Promise<AppKitRuntimeEventReceiptRecord>;
}

interface DragSession {
  readonly sessionId: string;
  readonly tabId: string;
  readonly sourceWindowId: string;
  readonly sourceIdentity: AppKitRuntimeHostIdentity;
}

interface WorkspaceDividerGesture {
  terminal?: boolean;
  readonly gestureId: string;
  readonly tabId: string;
  readonly attemptGeneration: string;
  readonly dividerIndex: number;
  readonly identity: AppKitRuntimeHostIdentity;
  readonly windowId: string;
  readonly windowGeneration: number;
  currentTopologyRevision: number;
  lastPointerSequence: number;
}

interface NativeWorkspaceDividerPointer {
  readonly phase: BrowserWorkspaceDividerPointerPhase;
  readonly pointerSequence: number;
  readonly attemptGeneration: string;
  readonly dividerIndex: number;
  readonly axis: "horizontal" | "vertical";
  readonly requestedPosition?: number;
}

interface PendingVisibilityDispatch {
  readonly event: AppKitRuntimeEventRecord;
  readonly promise: Promise<void>;
  readonly reject: (error: unknown) => void;
  readonly resolve: () => void;
}

interface LayoutObservation {
  readonly hosts: readonly AppKitRuntimeHostObservationRecord[];
}

function bridgeError(code: string, message: string): RionBridgeError {
  return new RionBridgeError({ code, message });
}

function requireIdentifier(value: unknown, field: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 256 ||
    value.trim() !== value ||
    value.includes("/") ||
    value.includes("\\") ||
    [...value].some((character) => character.codePointAt(0)! <= 0x1f)
  ) {
    throw bridgeError(
      "ELECTRON_MACOS_APPKIT_EVENT_ID_INVALID",
      `The native AppKit ${field} identity is malformed.`
    );
  }
  return value;
}

function optionalIdentifier(value: unknown, field: string): string | undefined {
  return value === undefined || value === null
    ? undefined
    : requireIdentifier(value, field);
}

function requireOrderedTabIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 128) {
    throw bridgeError(
      "ELECTRON_MACOS_APPKIT_EVENT_ORDER_INVALID",
      "The native AppKit action omitted its bounded complete tab order."
    );
  }
  const ordered = value.map((tabId) => requireIdentifier(tabId, "ordered tab"));
  if (new Set(ordered).size !== ordered.length) {
    throw bridgeError(
      "ELECTRON_MACOS_APPKIT_EVENT_ORDER_INVALID",
      "The native AppKit tab order contains duplicate identities."
    );
  }
  return ordered;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(
  value: Readonly<Record<string, unknown>>,
  keys: readonly string[]
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length &&
    actual.every((key, index) => key === expected[index]);
}

function requireModifierFocusTransition(
  action: Readonly<Record<string, unknown>>,
  actionType: ModifierFocusAction
): Readonly<{ modifierCount: number; tabId?: string }> {
  const hasTabId = Object.hasOwn(action, "tabId");
  if (!exactKeys(
    action,
    hasTabId
      ? ["type", "sourceWindowId", "modifierCount", "tabId"]
      : ["type", "sourceWindowId", "modifierCount"]
  )) {
    throw bridgeError(
      "ELECTRON_MACOS_APPKIT_MODIFIER_FOCUS_INVALID",
      "The AppKit modifier-focus transition contains unsupported fields."
    );
  }
  const modifierCount = action.modifierCount;
  if (
    !Number.isSafeInteger(modifierCount) ||
    (modifierCount as number) < (actionType === "modifierFocusNeutralized" ? 1 : 0) ||
    (modifierCount as number) > MAX_MOMENTARY_MODIFIER_COUNT
  ) {
    throw bridgeError(
      "ELECTRON_MACOS_APPKIT_MODIFIER_FOCUS_INVALID",
      "The AppKit modifier-focus transition has an invalid modifier count."
    );
  }
  return Object.freeze({
    modifierCount: modifierCount as number,
    ...(hasTabId ? { tabId: requireIdentifier(action.tabId, "tab") } : {})
  });
}

function requireModifierHandoffTransition(
  action: Readonly<Record<string, unknown>>
): Readonly<{ tabId?: string }> {
  const hasTabId = Object.hasOwn(action, "tabId");
  if (!exactKeys(
    action,
    hasTabId ? ["type", "sourceWindowId", "tabId"] : ["type", "sourceWindowId"]
  )) {
    throw bridgeError(
      "ELECTRON_MACOS_APPKIT_MODIFIER_HANDOFF_INVALID",
      "The AppKit tab-shortcut modifier handoff contains unsupported fields."
    );
  }
  return Object.freeze(hasTabId
    ? { tabId: requireIdentifier(action.tabId, "tab") }
    : {});
}

function requireFailedStatusIdentity(
  value: unknown,
  sourceWindowId: string,
  tabId: string,
  windowGeneration: number
): RuntimeTabStatusIdentityRecord {
  if (
    !isRecord(value) ||
    !exactKeys(value, [
      "attemptId",
      "phase",
      "tabId",
      "windowGeneration",
      "windowId"
    ]) ||
    value.phase !== "failed" ||
    value.windowId !== sourceWindowId ||
    value.tabId !== tabId ||
    value.windowGeneration !== windowGeneration
  ) {
    throw bridgeError(
      "ELECTRON_MACOS_APPKIT_RETRY_IDENTITY_STALE",
      "The AppKit retry action lost its exact failed-tab identity."
    );
  }
  return Object.freeze({
    attemptId: requireIdentifier(value.attemptId, "retry attempt"),
    phase: "failed",
    tabId,
    windowGeneration,
    windowId: sourceWindowId
  });
}

function requireNativeWorkspaceDividerPointer(
  value: unknown
): NativeWorkspaceDividerPointer {
  if (!isRecord(value)) {
    throw bridgeError(
      "ELECTRON_MACOS_APPKIT_DIVIDER_POINTER_INVALID",
      "The native AppKit divider omitted its exact pointer evidence."
    );
  }
  const phase = value.phase;
  const move = phase === "move";
  if (
    !exactKeys(value, move
      ? ["phase", "pointerSequence", "attemptGeneration", "dividerIndex",
          "axis", "requestedPosition"]
      : ["phase", "pointerSequence", "attemptGeneration", "dividerIndex",
          "axis"]) ||
    !["start", "move", "end", "cancel"].includes(String(phase)) ||
    !Number.isSafeInteger(value.pointerSequence) ||
    (value.pointerSequence as number) < 1 ||
    !Number.isSafeInteger(value.dividerIndex) ||
    (value.dividerIndex as number) < 0 ||
    (value.axis !== "horizontal" && value.axis !== "vertical") ||
    (move && (
      typeof value.requestedPosition !== "number" ||
      !Number.isFinite(value.requestedPosition) ||
      value.requestedPosition < 0 || value.requestedPosition > 1
    ))
  ) {
    throw bridgeError(
      "ELECTRON_MACOS_APPKIT_DIVIDER_POINTER_INVALID",
      "The native AppKit divider pointer phase, sequence, axis, or position is malformed."
    );
  }
  return Object.freeze({
    phase: phase as BrowserWorkspaceDividerPointerPhase,
    pointerSequence: value.pointerSequence as number,
    attemptGeneration: requireIdentifier(
      value.attemptGeneration,
      "workspace-divider attempt generation"
    ),
    dividerIndex: value.dividerIndex as number,
    axis: value.axis,
    ...(move ? { requestedPosition: value.requestedPosition as number } : {})
  });
}

function identitiesMatch(
  left: AppKitRuntimeHostIdentity,
  right: AppKitRuntimeHostIdentity
): boolean {
  return left.logicalWindowId === right.logicalWindowId &&
    left.launchGeneration === right.launchGeneration &&
    left.nativeGeneration === right.nativeGeneration;
}

function boundsMatch(
  left: Readonly<{ x: number; y: number; width: number; height: number }>,
  right: Readonly<{ x: number; y: number; width: number; height: number }>
): boolean {
  return left.x === right.x && left.y === right.y &&
    left.width === right.width && left.height === right.height;
}

function displayTargetsMatch(
  left: AppKitRuntimeHostObservationRecord["targetDisplay"],
  right: AppKitRuntimeHostObservationRecord["targetDisplay"]
): boolean {
  const leftFingerprint = left.fingerprint;
  const rightFingerprint = right.fingerprint;
  if (left.id !== right.id || Boolean(leftFingerprint) !== Boolean(rightFingerprint)) {
    return false;
  }
  if (!leftFingerprint || !rightFingerprint) return true;
  return leftFingerprint.label === rightFingerprint.label &&
    boundsMatch(leftFingerprint.bounds, rightFingerprint.bounds) &&
    leftFingerprint.resolution.width === rightFingerprint.resolution.width &&
    leftFingerprint.resolution.height === rightFingerprint.resolution.height &&
    leftFingerprint.scaleFactor === rightFingerprint.scaleFactor &&
    leftFingerprint.isPrimary === rightFingerprint.isPrimary &&
    leftFingerprint.isInternal === rightFingerprint.isInternal;
}

function layoutObservationsMatch(
  left: readonly AppKitRuntimeHostObservationRecord[],
  right: readonly AppKitRuntimeHostObservationRecord[]
): boolean {
  return left.length === right.length && left.every((host, index) => {
    const other = right[index];
    return other !== undefined &&
      identitiesMatch(host.identity, other.identity) &&
      host.windowGeneration === other.windowGeneration &&
      host.topologyRevision === other.topologyRevision &&
      boundsMatch(host.contentBounds, other.contentBounds) &&
      boundsMatch(host.normalBounds, other.normalBounds) &&
      boundsMatch(host.savedWorkArea, other.savedWorkArea) &&
      displayTargetsMatch(host.targetDisplay, other.targetDisplay) &&
      host.presentation === other.presentation &&
      JSON.stringify(host.attachedWebSurfaces) === JSON.stringify(other.attachedWebSurfaces) &&
      host.focused === other.focused &&
      host.minimized === other.minimized &&
      host.visible === other.visible;
  });
}

function validateHosts(
  identity: AppKitRuntimeHostIdentity,
  hosts: readonly AppKitRuntimeHostObservationRecord[]
): AppKitRuntimeHostObservationRecord[] {
  if (
    hosts.length < 1 ||
    hosts.length > 2 ||
    !identitiesMatch(hosts[0]!.identity, identity)
  ) {
    throw bridgeError(
      "ELECTRON_MACOS_APPKIT_EVENT_HOST_STALE",
      "The native AppKit event lost its exact primary host observation."
    );
  }
  return hosts.map((host) => Object.freeze({
    ...host,
    identity: Object.freeze({ ...host.identity }),
    contentBounds: Object.freeze({ ...host.contentBounds }),
    normalBounds: Object.freeze({ ...host.normalBounds }),
    savedWorkArea: Object.freeze({ ...host.savedWorkArea }),
    targetDisplay: Object.freeze({ ...host.targetDisplay })
  }));
}

function validateReceipt(
  event: AppKitRuntimeEventRecord,
  receipt: AppKitRuntimeEventReceiptRecord
): void {
  if (
    receipt.eventId !== event.eventId ||
    receipt.adapterSequence !== event.adapterSequence ||
    !Number.isSafeInteger(receipt.windowGeneration) ||
    receipt.windowGeneration < 1 ||
    !Number.isSafeInteger(receipt.topologyRevision) ||
    receipt.topologyRevision < 1
  ) {
    throw bridgeError(
      "ELECTRON_MACOS_APPKIT_EVENT_RECEIPT_INVALID",
      "Core returned a mismatched AppKit event terminal receipt."
    );
  }
  if (receipt.status === "applied" && !receipt.nativeApplied) {
    throw bridgeError(
      "ELECTRON_MACOS_APPKIT_EVENT_RECEIPT_INVALID",
      "Core marked an AppKit event applied without exact native evidence."
    );
  }
  if (
    receipt.status === "degraded" ||
    receipt.status === "failed" ||
    receipt.status === "indeterminate"
  ) {
    throw bridgeError(
      receipt.failureCode ?? "ELECTRON_MACOS_APPKIT_EVENT_NOT_APPLIED",
      "Core could not apply the exact native AppKit event."
    );
  }
}

function isExactVisibilityDispatch(
  event: AppKitRuntimeEventRecord,
  effect: CoreEffectRequest
): boolean {
  if (event.action.type !== "setWindowVisibility") return false;
  const primary = event.hosts[0];
  const action = effect.action;
  if (!primary || action.type !== "embeddedSetRuntimeWindowVisibility") {
    return false;
  }
  const appkitIdentity = action.appkitIdentity;
  return effect.parentOperationId === event.eventId &&
    effect.completionPolicy === "eventBound" &&
    effect.deadlineMs === undefined &&
    effect.target.kind === "app" &&
    effect.target.handleId === primary.identity.logicalWindowId &&
    action.windowId === primary.identity.logicalWindowId &&
    action.windowGeneration === primary.windowGeneration &&
    action.topologyRevision === primary.topologyRevision &&
    Number.isSafeInteger(action.lifecycleEpoch) &&
    action.lifecycleEpoch > 0 &&
    action.visible === event.action.visible &&
    appkitIdentity !== undefined &&
    identitiesMatch(appkitIdentity, primary.identity);
}

/**
 * Privileged Electron-main lane for authoritative AppKit callbacks.
 *
 * Native callbacks capture exact host evidence synchronously. This lane then
 * preserves callback order through Core and accepts completion only from the
 * typed event-bound receipt. It is never exposed through preload or renderer.
 */
export class MacosAppKitRuntimeEventBridge
implements MacosAppKitRendererActionPort {
  readonly #input: MacosAppKitRuntimeEventBridgeInput;
  readonly #dragSessions = new Map<string, DragSession>();
  readonly #workspaceDividerGestures = new Map<
    string,
    WorkspaceDividerGesture
  >();
  readonly #layoutSequences = new Map<string, number>();
  readonly #layoutObservations = new Map<string, LayoutObservation>();
  readonly #deferredLayoutWindowIds = new Set<string>();
  readonly #deferredLayouts = new Map<string, LayoutObservation>();
  readonly #placementSequences = new Map<string, number>();
  readonly #pendingVisibilityDispatches = new Map<
    string,
    PendingVisibilityDispatch
  >();
  readonly #terminalResults = new Set<Promise<unknown>>();
  readonly #unsubscribeCoreEvents: () => void;
  readonly #unsubscribeCoreFailures: (() => void) | undefined;
  #adapterSequence = 0;
  #disposePromise: Promise<void> | null = null;
  readonly #pendingTopology = new Map<string, {
    event: AppKitRuntimeEventRecord;
    resolve: (receipt: AppKitRuntimeEventReceiptRecord) => void;
    reject: (error: unknown) => void;
  }>();
  readonly #lanes = new Map<string, Promise<void>>();
  readonly #windowEvents = new RuntimeWindowProjectionFence();
  readonly #eventWaitAbort = new AbortController();

  #priorWindows(ids: readonly string[]): Promise<void> {
    return Promise.all(ids.map(id => this.#lanes.get(id))).then(() => undefined);
  }

  #retainWindows(ids: readonly string[], task: Promise<void>): void {
    this.#windowEvents.retain(ids.map(id => `window:${id}`), task);
    const tail = task.catch(() => undefined);
    for (const id of ids) this.#lanes.set(id, tail);
    void tail.then(() => {
      for (const id of ids) if (this.#lanes.get(id) === tail) this.#lanes.delete(id);
    });
  }
  #state: BridgeState = "open";

  constructor(input: MacosAppKitRuntimeEventBridgeInput) {
    this.#input = input;
    this.#unsubscribeCoreEvents = input.core.subscribeCoreEvents(
      (event) => this.#receiveCoreEvent(event)
    );
    this.#unsubscribeCoreFailures = input.core.subscribeCoreEventStreamFailures?.(() => {
      this.#eventWaitAbort.abort(bridgeError("ELECTRON_MACOS_APPKIT_EVENT_STREAM_FAILED",
        "The AppKit Core event stream failed before launch admission."));
      this.#state = "draining";
      this.#receiveCoreEvent({ type: "shutdown" });
    });
  }

  receiveAction(event: AppKitRuntimeActionEvent): void {
    if (this.#state !== "open") return;
    try {
      this.#receiveAction(event);
    } catch (error) {
      this.#input.onError(normalizeRionBridgeError(
        error,
        "ELECTRON_MACOS_APPKIT_EVENT_INVALID"
      ));
    }
  }

  receiveLayout(event: AppKitRuntimeLayoutEvent): void {
    if (this.#state !== "open") return;
    try {
      const hosts = validateHosts(event.identity, event.hosts);
      const key = this.#hostSequenceKey(event.identity);
      if (this.#deferredLayoutWindowIds.has(event.identity.logicalWindowId)) {
        this.#deferredLayouts.set(key, Object.freeze({ hosts }));
        return;
      }
      this.#dispatchLayoutObservation(key, event.identity, hosts);
    } catch (error) {
      this.#input.onError(normalizeRionBridgeError(
        error,
        "ELECTRON_MACOS_APPKIT_LAYOUT_EVENT_INVALID"
      ));
    }
  }

  captureWorkspaceAppearanceObservation(
    rawHosts: readonly AppKitRuntimeHostObservationRecord[]
  ): AppKitWorkspaceAppearanceObservationReceiptRecord {
    if (this.#state !== "open" || rawHosts.length < 1 || rawHosts.length > 128) {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_WORKSPACE_APPEARANCE_OBSERVATION_INVALID",
        "The AppKit workspace-appearance observation set is unavailable or unbounded."
      );
    }
    const seen = new Set<string>();
    const hosts = rawHosts.map((rawHost) => {
      const [host] = validateHosts(rawHost.identity, [rawHost]);
      const windowId = host!.identity.logicalWindowId;
      if (seen.has(windowId)) {
        throw bridgeError(
          "ELECTRON_MACOS_APPKIT_WORKSPACE_APPEARANCE_OBSERVATION_INVALID",
          "The AppKit workspace-appearance observation set contains a duplicate host."
        );
      }
      seen.add(windowId);
      return host!;
    });
    return Object.freeze({
      observationId: randomUUID(),
      adapterSequence: this.#nextAdapterSequence(),
      hosts
    });
  }

  beginSavedWindowRestore(windowId: string): void {
    if (this.#state !== "open") {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_EVENT_BRIDGE_DRAINING",
        "The AppKit event bridge cannot begin a saved-window restore while draining."
      );
    }
    this.#deferredLayoutWindowIds.add(requireIdentifier(windowId, "window"));
  }

  async finishSavedWindowRestore(windowId: string): Promise<void> {
    const exactWindowId = requireIdentifier(windowId, "window");
    if (
      this.#state !== "open" ||
      !this.#deferredLayoutWindowIds.has(exactWindowId)
    ) {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_RESTORE_LAYOUT_STALE",
        "The AppKit saved-window layout fence is no longer current."
      );
    }
    // EventBound coalescing: hidden restore callbacks are presentation-only
    // observations. Drain their latest exact value after the restore reaches a
    // terminal topology so they cannot overtake ownership or reorder effects.
    const deferredFor = () => [...this.#deferredLayouts.entries()].filter(
      ([, observation]) =>
        observation.hosts[0]?.identity.logicalWindowId === exactWindowId
    );
    try {
      while (true) {
        const deferred = deferredFor();
        if (deferred.length === 0) break;
        for (const [key, observation] of deferred) {
          this.#deferredLayouts.delete(key);
          const identity = observation.hosts[0]!.identity;
          await this.#submitLayoutObservation(key, identity, observation.hosts);
        }
      }
    } finally {
      // A failed drain still terminalizes this restore fence. Leaving the window
      // deferred would swallow every later native layout for its lifetime.
      for (const [key] of deferredFor()) this.#deferredLayouts.delete(key);
      this.#deferredLayoutWindowIds.delete(exactWindowId);
    }
  }

  /**
   * Terminal edge for a restore that failed before its committed topology.
   * The failure ends the ownership/ordering hazard the fence protected, so the
   * latest deferred exact observation is released as if it arrived now, just
   * like the success path; leaving it would hide the live host's geometry from
   * Core until an unrelated native layout callback. Never throws, so it cannot
   * replace the restore's original failure.
   */
  abortSavedWindowRestore(windowId: string): void {
    if (!this.#deferredLayoutWindowIds.delete(windowId)) return;
    const deferred = [...this.#deferredLayouts.entries()].filter(
      ([, observation]) =>
        observation.hosts[0]?.identity.logicalWindowId === windowId
    );
    for (const [key] of deferred) this.#deferredLayouts.delete(key);
    if (this.#state !== "open") return;
    for (const [key, observation] of deferred) {
      this.#dispatchLayoutObservation(
        key,
        observation.hosts[0]!.identity,
        observation.hosts
      );
    }
  }

  #dispatchLayoutObservation(
    key: string,
    identity: AppKitRuntimeHostIdentity,
    hosts: readonly AppKitRuntimeHostObservationRecord[]
  ): void {
    void this.#submitLayoutObservation(key, identity, hosts).catch(
      (error: unknown) => {
        const normalized = normalizeRionBridgeError(
          error,
          "ELECTRON_MACOS_APPKIT_EVENT_FAILED"
        );
        if (normalized.code === "ELECTRON_MACOS_APPKIT_OBSERVATION_STALE") return;
        this.#input.onError(normalized);
      }
    );
  }

  receiveCloseRequested(
    identity: AppKitRuntimeHostIdentity,
    rawHosts: readonly AppKitRuntimeHostObservationRecord[]
  ): void {
    if (this.#state !== "open") return;
    try {
      this.#enqueue(validateHosts(identity, rawHosts), { type: "closeWindow" });
    } catch (error) {
      this.#input.onError(normalizeRionBridgeError(
        error,
        "ELECTRON_MACOS_APPKIT_CLOSE_EVENT_INVALID"
      ));
    }
  }

  activateTab(
    rawHosts: readonly AppKitRuntimeHostObservationRecord[],
    tabId: string
  ): Promise<AppKitRuntimeEventReceiptRecord> {
    const hosts = this.#rendererHosts(rawHosts);
    return this.#submit(hosts, {
      type: "activate",
      tabId: requireIdentifier(tabId, "tab")
    });
  }

  closeWindow(
    rawHosts: readonly AppKitRuntimeHostObservationRecord[]
  ): Promise<AppKitRuntimeEventReceiptRecord> {
    return this.#submit(this.#rendererHosts(rawHosts), { type: "closeWindow" });
  }

  moveTab(
    rawHosts: readonly AppKitRuntimeHostObservationRecord[],
    input: Readonly<{
      sessionId: string;
      tabId: string;
      sourceWindowId: string;
      targetWindowId: string;
      beforeTabId?: string;
      orderedTabIds: readonly string[];
      refreshHosts?: boolean;
    }>
  ): Promise<AppKitRuntimeEventReceiptRecord> {
    const hosts = this.#rendererHosts(rawHosts);
    const sourceWindowId = requireIdentifier(input.sourceWindowId, "source window");
    const targetWindowId = requireIdentifier(input.targetWindowId, "target window");
    const observedWindowIds = new Set(hosts.map(
      (host) => host.identity.logicalWindowId
    ));
    if (
      !observedWindowIds.has(sourceWindowId) ||
      !observedWindowIds.has(targetWindowId) ||
      hosts.length !== (sourceWindowId === targetWindowId ? 1 : 2)
    ) {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_DRAG_HOST_FENCE_MISSING",
        "The renderer action lost an exact source or target AppKit host observation."
      );
    }
    return this.#submit(hosts, {
      type: "move",
      sessionId: requireIdentifier(input.sessionId, "drag session"),
      tabId: requireIdentifier(input.tabId, "tab"),
      sourceWindowId,
      targetWindowId,
      ...(input.beforeTabId === undefined
        ? {}
        : { beforeTabId: requireIdentifier(input.beforeTabId, "before tab") }),
      orderedTabIds: requireOrderedTabIds(input.orderedTabIds),
      phase: "drop"
    }, input.refreshHosts === true);
  }

  reorderTab(
    rawHosts: readonly AppKitRuntimeHostObservationRecord[],
    tabId: string,
    beforeTabId?: string
  ): Promise<AppKitRuntimeEventReceiptRecord> {
    const hosts = this.#rendererHosts(rawHosts);
    return this.#submit(hosts, {
      type: "reorder",
      tabId: requireIdentifier(tabId, "tab"),
      ...(beforeTabId === undefined
        ? {}
        : { beforeTabId: requireIdentifier(beforeTabId, "before tab") })
    });
  }

  setTabHidden(
    rawHosts: readonly AppKitRuntimeHostObservationRecord[],
    tabId: string,
    hidden: boolean
  ): Promise<AppKitRuntimeEventReceiptRecord> {
    return this.#submit(this.#rendererHosts(rawHosts), {
      type: "setTabHidden",
      tabId: requireIdentifier(tabId, "tab"),
      hidden
    });
  }

  setWindowVisibility(
    rawHosts: readonly AppKitRuntimeHostObservationRecord[],
    visible: boolean
  ): Promise<AppKitRuntimeEventReceiptRecord> {
    return this.#submit(this.#rendererHosts(rawHosts), {
      type: "setWindowVisibility",
      visible
    });
  }

  stopTab(
    rawHosts: readonly AppKitRuntimeHostObservationRecord[],
    tabId: string,
    orderedTabIds: readonly string[]
  ): Promise<AppKitRuntimeEventReceiptRecord> {
    const hosts = this.#rendererHosts(rawHosts);
    return this.#submit(hosts, {
      type: "stop",
      tabId: requireIdentifier(tabId, "tab"),
      orderedTabIds: requireOrderedTabIds(orderedTabIds)
    });
  }

  /** Waits only for AppKit callbacks admitted before this event-bound fence. */
  async settleCurrentEvents(): Promise<number> {
    await Promise.all([...this.#lanes.values()]);
    return this.#adapterSequence;
  }

  /** Includes native callbacks received before their Core effects are emitted. */
  settleWindowEvents(windowId: string): Promise<boolean> {
    return this.#windowEvents.settle(windowId, this.#eventWaitAbort.signal);
  }

  observeWindowEvents(windowId: string): RuntimeWindowProjectionProgress {
    if (this.#eventWaitAbort.signal.aborted) throw this.#eventWaitAbort.signal.reason;
    return this.#windowEvents.observe(windowId);
  }

  dispose(): Promise<void> {
    this.#eventWaitAbort.abort(bridgeError("ELECTRON_MACOS_APPKIT_EVENT_BRIDGE_DRAINING",
      "The AppKit event bridge stopped before launch admission."));
    if (this.#disposePromise) return this.#disposePromise;
    this.#state = "draining";
    this.#disposePromise = Promise.all([...this.#lanes.values()]).then(async () => {
      await Promise.allSettled([...this.#terminalResults]);
      this.#dragSessions.clear();
      this.#workspaceDividerGestures.clear();
      this.#layoutObservations.clear();
      this.#deferredLayoutWindowIds.clear();
      this.#deferredLayouts.clear();
      this.#pendingVisibilityDispatches.clear();
      this.#unsubscribeCoreEvents();
      this.#unsubscribeCoreFailures?.();
      this.#state = "disposed";
    });
    return this.#disposePromise;
  }

  #receiveAction(event: AppKitRuntimeActionEvent): void {
    const hosts = validateHosts(event.identity, event.hosts);
    const actionType = requireIdentifier(event.action.type, "action type");
    const sourceWindowId = requireIdentifier(
      event.action.sourceWindowId,
      "source window"
    );
    if (sourceWindowId !== event.identity.logicalWindowId && actionType !== "tabDragHover" && actionType !== "tabDragDrop") {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_EVENT_SOURCE_STALE",
        "The AppKit action source does not match the emitting host generation."
      );
    }
    if (this.#input.onTabDrag && forwardMacosRuntimeTabDrag(event.action, this.#input.onTabDrag)) return;
    switch (actionType) {
      case "activate":
        this.#enqueue(hosts, {
          type: "activate",
          tabId: requireIdentifier(event.action.tabId, "tab")
        });
        return;
      case "stop":
        this.#enqueue(hosts, {
          type: "stop",
          tabId: requireIdentifier(event.action.tabId, "tab"),
          orderedTabIds: requireOrderedTabIds(event.action.orderedTabIds)
        });
        return;
      case "reorder":
        this.#enqueue(hosts, {
          type: "reorder",
          tabId: requireIdentifier(event.action.tabId, "tab"),
          ...(optionalIdentifier(event.action.beforeTabId, "before tab") === undefined
            ? {}
            : { beforeTabId: optionalIdentifier(event.action.beforeTabId, "before tab") })
        });
        return;
      case "openLauncher": {
        if (!this.#input.onOpenLauncher) {
          throw bridgeError(
            "ELECTRON_MACOS_APPKIT_LAUNCHER_UNAVAILABLE",
            "The retained AppKit launcher has no privileged native handler."
          );
        }
        const request = Promise.resolve(this.#input.onOpenLauncher(Object.freeze({
          hosts,
          identity: event.identity
        })));
        void request.catch((error: unknown) => {
          this.#input.onError(normalizeRionBridgeError(
            error,
            "ELECTRON_MACOS_APPKIT_LAUNCHER_FAILED"
          ));
        });
        return;
      }
      case "openTabMenu": {
        if (!this.#input.onOpenTabMenu) {
          throw bridgeError(
            "ELECTRON_MACOS_APPKIT_TAB_MENU_UNAVAILABLE",
            "The retained AppKit tab menu has no privileged native handler."
          );
        }
        const request = Promise.resolve(this.#input.onOpenTabMenu(Object.freeze({
          hosts,
          identity: event.identity,
          tabId: requireIdentifier(event.action.tabId, "tab")
        })));
        void request.catch((error: unknown) => {
          this.#input.onError(normalizeRionBridgeError(
            error,
            "ELECTRON_MACOS_APPKIT_TAB_MENU_FAILED"
          ));
        });
        return;
      }
      case "retryFailed": {
        if (!this.#input.onRetryFailed) {
          throw bridgeError(
            "ELECTRON_MACOS_APPKIT_RETRY_UNAVAILABLE",
            "The retained AppKit failure status has no privileged retry handler."
          );
        }
        const tabId = requireIdentifier(event.action.tabId, "retry tab");
        const statusIdentity = requireFailedStatusIdentity(
          event.action.statusIdentity,
          sourceWindowId,
          tabId,
          hosts[0]!.windowGeneration
        );
        const request = Promise.resolve(this.#input.onRetryFailed(Object.freeze({
          hosts,
          identity: event.identity,
          statusIdentity,
          tabId
        })));
        void request.catch((error: unknown) => {
          this.#input.onError(normalizeRionBridgeError(
            error,
            "ELECTRON_MACOS_APPKIT_RETRY_FAILED"
          ));
        });
        return;
      }
      case "tabDragStart":
        this.#startDragSession(event, sourceWindowId);
        return;
      case "tabDragHover":
      case "tabDragDrop":
        this.#moveDragSession(event, hosts, actionType === "tabDragDrop" ? "drop" : "hover");
        return;
      case "tabDragMove":
        this.#requireDragSession(event, sourceWindowId);
        return;
      case "tabDragEnd": {
        const session = this.#requireDragSession(event, sourceWindowId);
        this.#dragSessions.delete(session.sessionId);
        return;
      }
      case "workspaceDividerPointer":
        this.#receiveWorkspaceDividerPointer(event, hosts, sourceWindowId);
        return;
      case "modifierFocusNeutralized":
      case "modifierFocusReasserted":
        this.#recordModifierFocusTransition(event, actionType, sourceWindowId);
        return;
      case "modifierHandoffStarted":
      case "modifierHandoffCompleted":
      case "modifierHandoffAbandoned":
        this.#recordModifierHandoffTransition(event, actionType, sourceWindowId);
        return;
      case "windowPlacementChanged":
      case "windowFocusChanged":
        this.#enqueue(hosts, {
          type: "windowState",
          placementSequence: this.#nextHostSequence(
            this.#placementSequences,
            event.identity,
            "placement"
          )
        });
        return;
      default:
        throw bridgeError(
          "ELECTRON_MACOS_APPKIT_ACTION_UNSUPPORTED",
          `The AppKit action ${actionType} is outside the migrated privileged event lane.`
        );
    }
  }

  #recordModifierFocusTransition(
    event: AppKitRuntimeActionEvent,
    actionType: ModifierFocusAction,
    sourceWindowId: string
  ): void {
    const transition = requireModifierFocusTransition(event.action, actionType);
    const reasserted = actionType === "modifierFocusReasserted";
    const capture = Promise.resolve().then(() => this.#input.core.invoke({
      type: "logsCapture",
      entries: [{
        level: "debug",
        source: "browser",
        event: reasserted
          ? "input.modifier-focus-reasserted"
          : "input.modifier-focus-neutralized",
        message: reasserted
          ? "Physically held Game Window modifiers were reasserted after focus returned."
          : "Game Window modifiers were neutralized before focus left.",
        contextRawJson: JSON.stringify({
          modifierCount: transition.modifierCount,
          platform: "macos",
          tabId: transition.tabId ?? null,
          windowId: sourceWindowId
        })
      }]
    }));
    this.#terminalResults.add(capture);
    void capture.then(
      () => this.#terminalResults.delete(capture),
      () => this.#terminalResults.delete(capture)
    );
  }

  #recordModifierHandoffTransition(
    event: AppKitRuntimeActionEvent,
    actionType: ModifierHandoffAction,
    sourceWindowId: string
  ): void {
    const transition = requireModifierHandoffTransition(event.action);
    const phase = actionType === "modifierHandoffStarted"
      ? "started"
      : actionType === "modifierHandoffCompleted" ? "completed" : "abandoned";
    const capture = Promise.resolve().then(() => this.#input.core.invoke({
      type: "logsCapture",
      entries: [{
        level: "debug",
        source: "browser",
        event: `input.tab-shortcut-modifier-handoff-${phase}`,
        message: `The Game Window tab-shortcut modifier handoff ${phase}.`,
        contextRawJson: JSON.stringify({
          platform: "macos",
          tabId: transition.tabId ?? null,
          windowId: sourceWindowId
        })
      }]
    }));
    this.#terminalResults.add(capture);
    void capture.then(
      () => this.#terminalResults.delete(capture),
      () => this.#terminalResults.delete(capture)
    );
  }

  #startDragSession(
    event: AppKitRuntimeActionEvent,
    sourceWindowId: string
  ): void {
    const sessionId = requireIdentifier(event.action.sessionId, "drag session");
    if (this.#dragSessions.has(sessionId)) {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_DRAG_SESSION_CONFLICT",
        "The AppKit drag session identity is already active."
      );
    }
    this.#dragSessions.set(sessionId, Object.freeze({
      sessionId,
      tabId: requireIdentifier(event.action.tabId, "drag tab"),
      sourceWindowId,
      sourceIdentity: event.identity
    }));
  }

  #receiveWorkspaceDividerPointer(
    event: AppKitRuntimeActionEvent,
    hosts: AppKitRuntimeHostObservationRecord[],
    sourceWindowId: string
  ): void {
    const pointer = requireNativeWorkspaceDividerPointer(
      event.action.statusIdentity
    );
    const gestureId = requireIdentifier(
      event.action.sessionId,
      "workspace-divider gesture"
    );
    const tabId = requireIdentifier(event.action.tabId, "workspace-divider tab");
    const primary = hosts[0]!;
    if (
      sourceWindowId !== event.identity.logicalWindowId ||
      primary.identity.logicalWindowId !== sourceWindowId ||
      !identitiesMatch(primary.identity, event.identity)
    ) {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_DIVIDER_HOST_STALE",
        "The native workspace divider lost its exact retained AppKit host."
      );
    }
    let gesture = this.#workspaceDividerGestures.get(gestureId);
    if (pointer.phase === "start") {
      if (
        gesture || pointer.pointerSequence !== 1 ||
        [...this.#workspaceDividerGestures.values()].some((candidate) =>
          candidate.windowId === sourceWindowId && candidate.tabId === tabId &&
          candidate.dividerIndex === pointer.dividerIndex
        )
      ) {
        throw bridgeError(
          "ELECTRON_MACOS_APPKIT_DIVIDER_GESTURE_CONFLICT",
          "The native workspace divider gesture conflicts with a live pointer owner."
        );
      }
      gesture = {
        gestureId,
        tabId,
        attemptGeneration: pointer.attemptGeneration,
        dividerIndex: pointer.dividerIndex,
        identity: event.identity,
        windowId: sourceWindowId,
        windowGeneration: primary.windowGeneration,
        currentTopologyRevision: primary.topologyRevision,
        lastPointerSequence: pointer.pointerSequence
      };
      this.#workspaceDividerGestures.set(gestureId, gesture);
    } else if (
      !gesture || gesture.tabId !== tabId ||
      gesture.attemptGeneration !== pointer.attemptGeneration ||
      gesture.dividerIndex !== pointer.dividerIndex ||
      gesture.windowId !== sourceWindowId ||
      gesture.windowGeneration !== primary.windowGeneration ||
      !identitiesMatch(gesture.identity, event.identity) ||
      pointer.pointerSequence !== gesture.lastPointerSequence + 1
    ) {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_DIVIDER_GESTURE_STALE",
        "The native workspace divider pointer lost its monotonic gesture fence."
      );
    } else {
      gesture.lastPointerSequence = pointer.pointerSequence;
    }
    this.#enqueueWorkspaceDivider(gesture, primary, pointer);
  }

  #enqueueWorkspaceDivider(
    gesture: WorkspaceDividerGesture,
    nativeHost: AppKitRuntimeHostObservationRecord,
    pointer: NativeWorkspaceDividerPointer
  ): void {
    const sequence = this.#nextAdapterSequence();
    const result = this.#priorWindows([gesture.windowId])
      .catch(() => undefined)
      .then(async () => {
        if (this.#state === "disposed") {
          throw bridgeError(
            "ELECTRON_MACOS_APPKIT_EVENT_BRIDGE_DISPOSED",
            "The AppKit divider lane was disposed before completion."
          );
        }
        if (gesture.terminal) return;
        const current = this.#workspaceDividerGestures.get(gesture.gestureId);
        if (current !== gesture) {
          throw bridgeError(
            "ELECTRON_MACOS_APPKIT_DIVIDER_GESTURE_STALE",
            "The AppKit divider gesture terminalized before its queued pointer event."
          );
        }
        const appkitHost = Object.freeze({
          ...nativeHost,
          identity: Object.freeze({ ...nativeHost.identity }),
          topologyRevision: gesture.currentTopologyRevision,
          windowGeneration: gesture.windowGeneration,
          contentBounds: Object.freeze({ ...nativeHost.contentBounds }),
          normalBounds: Object.freeze({ ...nativeHost.normalBounds }),
          savedWorkArea: Object.freeze({ ...nativeHost.savedWorkArea }),
          targetDisplay: Object.freeze({ ...nativeHost.targetDisplay })
        });
        const coreEvent = Object.freeze({
          eventId: randomUUID(),
          gestureId: gesture.gestureId,
          pointerSequence: pointer.pointerSequence,
          phase: pointer.phase,
          platform: "macos",
          hostIdentity: Object.freeze({
            kind: "appkit",
            identity: Object.freeze({ ...gesture.identity })
          }),
          appkitHost,
          appkitAdapterSequence: sequence,
          windowId: gesture.windowId,
          tabId: gesture.tabId,
          attemptGeneration: gesture.attemptGeneration,
          windowGeneration: gesture.windowGeneration,
          topologyRevision: gesture.currentTopologyRevision,
          dividerIndex: gesture.dividerIndex,
          ...(pointer.requestedPosition === undefined
            ? {}
            : { requestedPosition: pointer.requestedPosition })
        } satisfies BrowserWorkspaceDividerPointerRecord);
        const receipt = await this.#input.core.invoke({
          type: "browserWorkspaceDividerPointer",
          event: coreEvent
        });
        if (!isExactWorkspaceDividerReceipt(coreEvent, receipt)) {
          throw bridgeError(
            receipt.failureCode ?? "ELECTRON_MACOS_APPKIT_DIVIDER_RECEIPT_INVALID",
            "Core returned a mismatched workspace-divider terminal receipt."
          );
        }
        gesture.currentTopologyRevision = receipt.topologyRevision;
        if (receipt.status === "superseded" || receipt.status === "cancelled") {
          gesture.terminal = true;
          this.#workspaceDividerGestures.delete(gesture.gestureId);
          this.#input.onDividerTerminal?.(gesture.identity, gesture.gestureId);
        }
        if (pointer.phase === "end" || pointer.phase === "cancel") {
          this.#workspaceDividerGestures.delete(gesture.gestureId);
        }
      });
    this.#retainWindows([gesture.windowId], result.then(() => undefined));
    void result.catch((error: unknown) => {
      gesture.terminal = true;
      this.#workspaceDividerGestures.delete(gesture.gestureId);
      this.#input.onDividerTerminal?.(gesture.identity, gesture.gestureId);
      this.#input.onError(normalizeRionBridgeError(
        error,
        "ELECTRON_MACOS_APPKIT_DIVIDER_EVENT_FAILED"
      ));
    });
  }

  #requireDragSession(
    event: AppKitRuntimeActionEvent,
    sourceWindowId: string
  ): DragSession {
    const sessionId = requireIdentifier(event.action.sessionId, "drag session");
    const session = this.#dragSessions.get(sessionId);
    if (
      !session ||
      session.sourceWindowId !== sourceWindowId ||
      !identitiesMatch(session.sourceIdentity, event.hosts.find(
        (host) => host.identity.logicalWindowId === sourceWindowId
      )?.identity ?? event.identity)
    ) {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_DRAG_SESSION_STALE",
        "The AppKit drag session lost its exact source host generation."
      );
    }
    return session;
  }

  #moveDragSession(
    event: AppKitRuntimeActionEvent,
    hosts: AppKitRuntimeHostObservationRecord[],
    phase: "hover" | "drop"
  ): void {
    const sourceWindowId = requireIdentifier(
      event.action.sourceWindowId,
      "drag source window"
    );
    const session = this.#requireDragSession(event, sourceWindowId);
    const tabId = requireIdentifier(event.action.tabId, "drag tab");
    if (tabId !== session.tabId) {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_DRAG_TAB_STALE",
        "The AppKit drag tab no longer matches its native session."
      );
    }
    const targetWindowId = requireIdentifier(
      event.action.targetWindowId ?? event.action.windowId,
      "drag target window"
    );
    this.#enqueue(hosts, {
      type: "move",
      sessionId: session.sessionId,
      tabId,
      sourceWindowId,
      targetWindowId,
      ...(optionalIdentifier(event.action.beforeTabId, "before tab") === undefined
        ? {}
        : { beforeTabId: optionalIdentifier(event.action.beforeTabId, "before tab") }),
      orderedTabIds: requireOrderedTabIds(event.action.orderedTabIds),
      phase
    });
    if (phase === "drop") this.#dragSessions.delete(session.sessionId);
  }

  #enqueue(
    hosts: AppKitRuntimeHostObservationRecord[],
    action: AppKitRuntimeEventActionRecord
  ): void {
    void this.#submit(hosts, action).catch((error: unknown) => {
      const normalized = normalizeRionBridgeError(
        error,
        "ELECTRON_MACOS_APPKIT_EVENT_FAILED"
      );
      if (
        (action.type === "layout" || action.type === "windowState") &&
        normalized.code === "ELECTRON_MACOS_APPKIT_OBSERVATION_STALE"
      ) {
        return;
      }
      this.#input.onError(normalized);
    });
  }

  #submit(
    hosts: AppKitRuntimeHostObservationRecord[],
    action: AppKitRuntimeEventActionRecord,
    refreshHosts = false
  ): Promise<AppKitRuntimeEventReceiptRecord> {
    if (this.#state !== "open") {
      return Promise.reject(bridgeError(
        "ELECTRON_MACOS_APPKIT_EVENT_BRIDGE_DRAINING",
        "The privileged AppKit event lane is no longer accepting actions."
      ));
    }
    const sequence = this.#nextAdapterSequence();
    const windowIds = hosts.map(host => host.identity.logicalWindowId);
    const start = this.#priorWindows(windowIds)
      .catch(() => undefined)
      .then(async () => {
        if (this.#state === "disposed") {
          throw bridgeError(
            "ELECTRON_MACOS_APPKIT_EVENT_BRIDGE_DISPOSED",
            "The privileged AppKit event lane was disposed before completion."
          );
        }
        const currentHosts = refreshHosts || action.type === "layout" || action.type === "windowState"
          ? await this.#preparePassiveHostsForDispatch(hosts)
          : hosts;
        const event = Object.freeze({
          eventId: randomUUID(),
          adapterSequence: sequence,
          hosts: currentHosts,
          action
        } satisfies AppKitRuntimeEventRecord);
        const dispatch = action.type === "setWindowVisibility"
          ? this.#armVisibilityDispatch(event)
          : undefined;
        const topology = action.type === "stop" ? new Promise<AppKitRuntimeEventReceiptRecord>((resolve, reject) => {
          this.#pendingTopology.set(event.eventId, { event, resolve, reject });
        }) : undefined;
        let invocation: Promise<AppKitRuntimeEventReceiptRecord>;
        try {
          invocation = this.#input.core.invoke({
            type: "browserAppKitRuntimeEvent",
            event
          });
        } catch (error) {
          if (dispatch) this.#clearVisibilityDispatch(event.eventId, dispatch);
          this.#pendingTopology.delete(event.eventId);
          throw error;
        }
        const terminal = invocation.then((receipt) => {
          validateReceipt(event, receipt);
          return receipt;
        });
        if (dispatch) {
          void terminal.then(
            () => this.#clearVisibilityDispatch(event.eventId, dispatch),
            () => this.#clearVisibilityDispatch(event.eventId, dispatch)
          );
        }
        if (topology) {
          this.#terminalResults.add(terminal);
          void terminal.then(receipt => {
            this.#pendingTopology.delete(event.eventId);
            this.#terminalResults.delete(terminal);
            if (receipt.failureCode) this.#input.onError({ code: receipt.failureCode,
              message: "The closed tab's background cleanup did not complete successfully." });
          }, error => {
            this.#pendingTopology.delete(event.eventId);
            this.#terminalResults.delete(terminal);
            this.#input.onError(normalizeRionBridgeError(error, "ELECTRON_TAB_CLEANUP_FAILED"));
          });
        }
        // EventBound: either the exact topology receipt or the original terminal ends admission.
        const response = topology ? new Promise<AppKitRuntimeEventReceiptRecord>((resolve, reject) => {
          void topology.then(resolve, reject);
          void terminal.then(resolve, reject);
        }) : terminal;
        const release = dispatch
          ? new Promise<void>((resolve, reject) => {
              void dispatch.promise.then(resolve, reject);
              void terminal.then(() => resolve(), () => resolve());
            })
          : response.then(() => undefined);
        return {
          release,
          terminal: response
        };
      });
    const result = start.then(({ terminal }) => terminal);
    this.#retainWindows(windowIds, start.then(({ release }) => release).catch(error => {
      // A retired passive observation is already a classified supersede in
      // #enqueue. Its waiter must validate current topology, not revive it as an error.
      if ((action.type === "layout" || action.type === "windowState") &&
          normalizeRionBridgeError(error).code === "ELECTRON_MACOS_APPKIT_OBSERVATION_STALE") return;
      throw error;
    }));
    this.#terminalResults.add(result);
    void result.then(
      () => this.#terminalResults.delete(result),
      () => this.#terminalResults.delete(result)
    );
    return result;
  }

  async #preparePassiveHostsForDispatch(
    capturedHosts: readonly AppKitRuntimeHostObservationRecord[]
  ): Promise<AppKitRuntimeHostObservationRecord[]> {
    const refreshed = await this.#input.preparePassiveEventDispatch?.(
      capturedHosts
    ) ?? capturedHosts;
    if (
      refreshed.length !== capturedHosts.length ||
      refreshed.some((host, index) => !identitiesMatch(
        host.identity,
        capturedHosts[index]!.identity
      ))
    ) {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_EVENT_HOST_STALE",
        "The native AppKit event host changed before its ordered Core dispatch."
      );
    }
    return validateHosts(refreshed[0]!.identity, refreshed);
  }

  #submitLayoutObservation(
    key: string,
    identity: AppKitRuntimeHostIdentity,
    hosts: readonly AppKitRuntimeHostObservationRecord[]
  ): Promise<void> {
    const previous = this.#layoutObservations.get(key);
    if (previous && layoutObservationsMatch(previous.hosts, hosts)) {
      return Promise.resolve();
    }
    const observation = Object.freeze({ hosts });
    this.#layoutObservations.set(key, observation);
    // EventBound coalescing: an exact repeat contains no new authoritative
    // host truth. Remember it before dispatch so native layout callbacks
    // cannot fill the ordered Core lane while the first receipt is pending.
    return this.#submit([...hosts], {
      type: "layout",
      layoutSequence: this.#nextHostSequence(
        this.#layoutSequences,
        identity,
        "layout"
      )
    }).then(() => undefined, (error: unknown) => {
      if (this.#layoutObservations.get(key) === observation) {
        this.#layoutObservations.delete(key);
      }
      throw error;
    });
  }

  #armVisibilityDispatch(
    event: AppKitRuntimeEventRecord
  ): PendingVisibilityDispatch {
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const pending = {
      event,
      promise: new Promise<void>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
      }),
      reject: (error: unknown) => reject(error),
      resolve: () => resolve()
    } satisfies PendingVisibilityDispatch;
    this.#pendingVisibilityDispatches.set(event.eventId, pending);
    return pending;
  }

  #clearVisibilityDispatch(
    eventId: string,
    pending: PendingVisibilityDispatch
  ): void {
    if (this.#pendingVisibilityDispatches.get(eventId) === pending) {
      this.#pendingVisibilityDispatches.delete(eventId);
    }
  }

  #receiveCoreEvent(event: CoreEvent): void {
    if (event.type === "appKitTopologyCommitted") {
      const pending = this.#pendingTopology.get(event.receipt.eventId);
      if (!pending) return;
      try {
        validateReceipt(pending.event, event.receipt);
        if (!event.receipt.topologyCommitted || !event.receipt.nativeApplied || event.receipt.status !== "applied") {
          throw bridgeError("ELECTRON_TAB_TOPOLOGY_RECEIPT_INVALID", "Core did not confirm the exact visible tab close.");
        }
        pending.resolve(event.receipt);
      } catch (error) { pending.reject(error); }
      this.#pendingTopology.delete(event.receipt.eventId);
      return;
    }
    if (event.type === "shutdown") {
      const error = bridgeError(
        "ELECTRON_MACOS_APPKIT_EVENT_STREAM_CLOSED",
        "Core stopped before the AppKit visibility effect was dispatched."
      );
      for (const pending of this.#pendingVisibilityDispatches.values()) {
        pending.reject(error);
      }
      this.#pendingVisibilityDispatches.clear();
      for (const pending of this.#pendingTopology.values()) pending.reject(error);
      this.#pendingTopology.clear();
      return;
    }
    if (event.type !== "coreEffects") return;
    for (const effect of event.effects) {
      const eventId = effect.parentOperationId;
      if (!eventId) continue;
      const pending = this.#pendingVisibilityDispatches.get(eventId);
      if (!pending) continue;
      this.#pendingVisibilityDispatches.delete(eventId);
      if (isExactVisibilityDispatch(pending.event, effect)) {
        pending.resolve();
        continue;
      }
      const error = bridgeError(
        "ELECTRON_MACOS_APPKIT_VISIBILITY_DISPATCH_INVALID",
        "Core emitted mismatched AppKit visibility effect-dispatch evidence."
      );
      pending.reject(error);
      this.#input.onError(normalizeRionBridgeError(
        error,
        "ELECTRON_MACOS_APPKIT_VISIBILITY_DISPATCH_INVALID"
      ));
    }
  }

  #rendererHosts(
    rawHosts: readonly AppKitRuntimeHostObservationRecord[]
  ): AppKitRuntimeHostObservationRecord[] {
    const primary = rawHosts[0];
    if (!primary) {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_EVENT_HOST_STALE",
        "The renderer action has no exact primary AppKit host observation."
      );
    }
    return validateHosts(primary.identity, rawHosts);
  }

  #nextAdapterSequence(): number {
    const next = this.#adapterSequence + 1;
    if (!Number.isSafeInteger(next)) {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_EVENT_SEQUENCE_EXHAUSTED",
        "The AppKit adapter event sequence is exhausted."
      );
    }
    this.#adapterSequence = next;
    return next;
  }

  #nextHostSequence(
    sequences: Map<string, number>,
    identity: AppKitRuntimeHostIdentity,
    field: string
  ): number {
    const key = this.#hostSequenceKey(identity);
    const next = (sequences.get(key) ?? 0) + 1;
    if (!Number.isSafeInteger(next)) {
      throw bridgeError(
        "ELECTRON_MACOS_APPKIT_EVENT_SEQUENCE_EXHAUSTED",
        `The AppKit ${field} sequence is exhausted.`
      );
    }
    sequences.set(key, next);
    return next;
  }

  #hostSequenceKey(identity: AppKitRuntimeHostIdentity): string {
    return `${identity.logicalWindowId}\u0000${identity.launchGeneration}\u0000${identity.nativeGeneration}`;
  }
}
