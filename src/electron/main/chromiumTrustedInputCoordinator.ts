import type {
  BrowserAction,
  BrowserActionRequest,
  EmbeddedKeyEffectRecord
} from "../../shared/generated";
import { RionBridgeError } from "../ipc/errors";
import { isPointerBrowserAction } from "./chromiumPointerBrowserAction";
import {
  ChromiumTrustedInputSequenceFailure,
  executeChromiumTrustedKeySequence,
  type ChromiumEmbeddedInputCorePort
} from "./chromiumTrustedInputSequenceExecutor";
import type { ChromiumTrustedInputPlatform } from
  "./chromiumTrustedInputKeySequence";

type CoordinatorState = "open" | "draining" | "disposed";

export interface ChromiumTrustedInputSurfaceIdentity {
  readonly roleId: string;
  readonly surfaceGeneration: number;
  readonly documentInstanceId: string;
  readonly state: "active" | "closing";
}

export interface ChromiumTrustedInputSurfacePort {
  resolveInputSurface: (
    roleId: string
  ) => ChromiumTrustedInputSurfaceIdentity | null;
  subscribeTrustedInputLifecycle?: (listener: (event: Readonly<{
    roleId: string;
    generation: number;
    reason: "document-superseded" | "surface-retired";
  }>) => void) => () => void;
}

export interface ChromiumNativeTrustedInputRequest {
  readonly requestId: string;
  readonly parentRequestId?: string;
  readonly roleId: string;
  readonly inputEpoch: number;
  readonly intent: "normal" | "cleanup";
  readonly scheduledAtMs: number;
  readonly deadlineMs: number;
  readonly surfaceGeneration: number;
  readonly expectedInputNeutralityBefore: boolean;
  readonly expectedInputNeutralityAfter: boolean;
  readonly action: BrowserAction;
  readonly keyEffect?: EmbeddedKeyEffectRecord;
  readonly physicalModifierCodes?: readonly string[];
  readonly pointerReleaseOnly?: boolean;
}

export interface ChromiumNativeTrustedInputReceipt {
  readonly requestId: string;
  readonly roleId: string;
  readonly inputEpoch: number;
  readonly surfaceGeneration: number;
  readonly status: "applied" | "failed" | "indeterminate" | "superseded";
  readonly completedAtMs: number;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  /** True only when the native owner proved that no key/button remains held. */
  readonly confirmedInputNeutrality: boolean;
}

export interface ChromiumNativeTrustedInputPort {
  /**
   * Deadline-bound native submission. The platform adapter must terminalize
   * from its exact callback before `deadlineMs`; it may not poll or infer
   * success from elapsed time. A rejected promise is treated as indeterminate.
   */
  dispatch: (
    request: ChromiumNativeTrustedInputRequest
  ) => Promise<ChromiumNativeTrustedInputReceipt>;
  observeMacroKey?: (
    identity: ChromiumTrustedInputGuardObservationIdentity,
    payload: unknown
  ) => boolean;
}

export interface ChromiumTrustedInputGuardObservationIdentity {
  readonly roleId: string;
  readonly generation: number;
  readonly documentInstanceId: string;
}

export interface ChromiumTrustedInputCoordinatorInput {
  readonly native: ChromiumNativeTrustedInputPort;
  readonly surfaces: ChromiumTrustedInputSurfacePort;
  readonly embeddedInput: ChromiumEmbeddedInputCorePort;
  readonly platform: ChromiumTrustedInputPlatform;
  readonly nowMs: () => number;
  readonly preflightAutomaticInputContext?: (
    roleId: string,
    surfaceGeneration: number
  ) => void | Promise<void>;
  readonly onRecoveryProof?: (proof: ChromiumTrustedInputRecoveryProof) => void;
}

export interface ChromiumTrustedInputRecoveryProof {
  readonly kind: "cleanup-neutral";
  readonly requestId: string;
  readonly roleId: string;
  readonly inputEpoch: number;
  readonly surfaceGeneration: number;
}

type PressablePointerAction = Extract<BrowserAction, { type: "click" | "pointer" }>;

function isPressablePointerAction(action: BrowserAction): action is PressablePointerAction {
  return action.type === "click" || action.type === "pointer";
}

interface RoleLaneState {
  documentInstanceId: string;
  recoveryParentRequestId?: string;
  inputEpoch: number;
  readonly surfaceGeneration: number;
  quarantined: boolean;
  hasHeldKeys: boolean;
  heldKeyCodes: Set<string>;
  uncertainKeyCodes: Set<string>;
  /** The button that may still be pressed: a held drag or an unproven press. */
  uncertainPointer: PressablePointerAction | null;
}

/**
 * Moves an unfenced lane to the document that replaced its own. A button held
 * by a drag went away with the document that received its press.
 */
function adoptReplacementDocument(state: RoleLaneState, documentInstanceId: string): void {
  if (state.documentInstanceId === documentInstanceId) return;
  state.documentInstanceId = documentInstanceId;
  state.uncertainPointer = null;
}

interface DocumentReplacementQuarantine {
  readonly operationId: string;
  readonly surfaceGeneration: number;
}

export interface ChromiumTrustedInputDocumentReplacementLease {
  readonly documentInstanceId: string;
  readonly inputEpoch: number;
  readonly operationId: string;
  readonly roleId: string;
  readonly surfaceGeneration: number;
}

function inputError(code: string, message: string): RionBridgeError {
  return new RionBridgeError({ code, message });
}

function fail(code: string, message: string): never {
  throw inputError(code, message);
}

function requireIdentifier(value: unknown, field: string): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 256 ||
    value.trim() !== value ||
    value.includes("/") ||
    value.includes("\\") ||
    [...value].some((character) => character.codePointAt(0)! <= 0x1f)
  ) {
    fail("ELECTRON_CHROMIUM_INPUT_INVALID", `Core supplied an invalid ${field}.`);
  }
}

function requireSafeInteger(value: unknown, field: string, minimum = 0): void {
  if (!Number.isSafeInteger(value) || (value as number) < minimum) {
    fail("ELECTRON_CHROMIUM_INPUT_INVALID", `Core supplied an invalid ${field}.`);
  }
}

function validateAction(action: BrowserAction): void {
  if (!action || typeof action !== "object") {
    fail("ELECTRON_CHROMIUM_INPUT_INVALID", "Core supplied an invalid browser action.");
  }
  if (action.type === "focus") return;
  if (action.type === "reassertHeldKeys") return;
  if (action.type === "neutralizeInput") return;
  if (action.type === "key") {
    const modifiers = new Set(["primary", "ctrl", "alt", "shift", "meta"]);
    const modifierCodes = new Set([
      "ControlLeft", "ControlRight", "AltLeft", "AltRight",
      "ShiftLeft", "ShiftRight", "MetaLeft", "MetaRight"
    ]);
    if (
      !(["tap", "hold", "release"] as const).includes(action.phase) ||
      typeof action.key !== "string" ||
      action.key.length === 0 ||
      action.key.length > 128 ||
      (action.code !== null &&
        (typeof action.code !== "string" || action.code.length > 128)) ||
      !Array.isArray(action.modifiers) ||
      new Set(action.modifiers).size !== action.modifiers.length ||
      action.modifiers.some((modifier) => !modifiers.has(modifier)) ||
      (action.exactModifierCodes !== null && (
        !Array.isArray(action.exactModifierCodes) ||
        action.exactModifierCodes.length > 8 ||
        new Set(action.exactModifierCodes).size !== action.exactModifierCodes.length ||
        action.exactModifierCodes.some((code) => !modifierCodes.has(code))
      )) ||
      !(["synthetic", "physical-pass-through"] as const)
        .includes(action.modifierOwnership) ||
      typeof action.ownerId !== "string" ||
      action.ownerId.length === 0 ||
      action.ownerId.length > 256
    ) {
      fail("ELECTRON_CHROMIUM_INPUT_INVALID", "Core supplied an invalid key action.");
    }
    return;
  }
  if (isPointerBrowserAction(action)) {
    const anchors = new Set([
      null,
      "top-left",
      "top-center",
      "top-right",
      "center-left",
      "center",
      "center-right",
      "bottom-left",
      "bottom-center",
      "bottom-right"
    ]);
    if (
      !anchors.has(action.anchor) ||
      !(["percent", "px", "reference-px"] as const).includes(action.unit) ||
      !Number.isFinite(action.x) ||
      !Number.isFinite(action.y) ||
      (action.type === "wheel"
        ? !Number.isFinite(action.deltaX) || !Number.isFinite(action.deltaY)
        : !(["left", "middle", "right"] as const).includes(action.button)) ||
      (action.type === "pointer" &&
        !(["down", "move", "up"] as const).includes(action.phase))
    ) {
      fail("ELECTRON_CHROMIUM_INPUT_INVALID", "Core supplied an invalid pointer action.");
    }
    return;
  }
  fail("ELECTRON_CHROMIUM_INPUT_INVALID", "Core supplied an unknown browser action.");
}

function validateRequest(request: BrowserActionRequest): void {
  requireIdentifier(request.requestId, "browser-action request identity");
  requireIdentifier(request.roleId, "browser-action role identity");
  if (
    request.origin !== "macro" ||
    (request.intent !== "normal" && request.intent !== "cleanup")
  ) {
    fail("ELECTRON_CHROMIUM_INPUT_INVALID", "Core supplied an invalid browser-action origin or intent.");
  }
  requireSafeInteger(request.inputEpoch, "input epoch");
  requireSafeInteger(request.scheduledAtMs, "scheduled time", 1);
  requireSafeInteger(request.deadlineMs, "deadline", 1);
  if (request.scheduledAtMs > request.deadlineMs) {
    fail("ELECTRON_CHROMIUM_INPUT_INVALID", "The browser-action deadline precedes its schedule.");
  }
  const hasSurfaceGeneration = request.surfaceGeneration !== undefined;
  const hasDocumentInstanceId = request.documentInstanceId !== undefined;
  if (hasSurfaceGeneration !== hasDocumentInstanceId) {
    fail(
      "ELECTRON_CHROMIUM_INPUT_INVALID",
      "Core supplied an incomplete browser-action surface fence."
    );
  }
  if (hasSurfaceGeneration) {
    requireSafeInteger(request.surfaceGeneration, "surface generation", 1);
    requireIdentifier(request.documentInstanceId, "document instance identity");
  }
  validateAction(request.action);
}

function validateSurface(
  surface: ChromiumTrustedInputSurfaceIdentity | null,
  roleId: string,
  intent: BrowserActionRequest["intent"]
): ChromiumTrustedInputSurfaceIdentity {
  if (!surface) {
    fail("ELECTRON_CHROMIUM_INPUT_ROLE_NOT_FOUND", "The role has no Chromium input surface.");
  }
  requireSafeInteger(surface.surfaceGeneration, "surface generation", 1);
  requireIdentifier(surface.documentInstanceId, "document instance identity");
  if (surface.roleId !== roleId || !(["active", "closing"] as const).includes(surface.state)) {
    fail("ELECTRON_CHROMIUM_INPUT_SURFACE_INVALID", "The Chromium input surface identity is invalid.");
  }
  if (intent === "normal" && surface.state !== "active") {
    fail(
      "SYSTEM_TRUSTED_INPUT_QUARANTINED",
      "The role is closing and cannot accept normal automatic input."
    );
  }
  return surface;
}

function validNativeError(code: unknown, message: unknown): boolean {
  return typeof code === "string" &&
    /^[A-Z][A-Z0-9_]{2,95}$/u.test(code) &&
    typeof message === "string" &&
    message.length > 0 &&
    message.length <= 1024 &&
    message.trim() === message &&
    ![...message].some((character) => {
      const point = character.codePointAt(0)!;
      return point <= 0x1f || point === 0x7f;
    });
}

function receiptMatches(
  receipt: unknown,
  request: ChromiumNativeTrustedInputRequest,
  observedAtMs: number
): receipt is ChromiumNativeTrustedInputReceipt {
  if (!receipt || typeof receipt !== "object") return false;
  const candidate = receipt as Partial<ChromiumNativeTrustedInputReceipt>;
  const validStatus = (["applied", "failed", "indeterminate", "superseded"] as const)
    .includes(candidate.status as ChromiumNativeTrustedInputReceipt["status"]);
  const exactIdentity = candidate.requestId === request.requestId &&
    candidate.roleId === request.roleId &&
    candidate.inputEpoch === request.inputEpoch &&
    candidate.surfaceGeneration === request.surfaceGeneration;
  const validCompletion = Number.isSafeInteger(candidate.completedAtMs) &&
    candidate.completedAtMs! >= request.scheduledAtMs &&
    candidate.completedAtMs! <= observedAtMs;
  const validError = candidate.status === "applied"
    ? candidate.errorCode === null && candidate.errorMessage === null &&
      candidate.confirmedInputNeutrality === request.expectedInputNeutralityAfter
    : validNativeError(candidate.errorCode, candidate.errorMessage) &&
      (candidate.status === "indeterminate"
        ? candidate.confirmedInputNeutrality === false
        : candidate.confirmedInputNeutrality === request.expectedInputNeutralityBefore);
  return validStatus && exactIdentity && validCompletion && validError &&
    typeof candidate.confirmedInputNeutrality === "boolean";
}

/**
 * Serializes automatic input per role and accepts only exact native terminal
 * receipts. Chromium/WebContents is not the authority for background input;
 * only the injected AppKit or Win32 adapter may implement this port.
 */
export class ChromiumTrustedInputCoordinator {
  readonly #input: ChromiumTrustedInputCoordinatorInput;
  readonly #tails = new Map<string, Promise<void>>();
  readonly #roleStates = new Map<string, RoleLaneState>();
  readonly #documentReplacementLeases = new Map<
    string,
    Map<string, ChromiumTrustedInputDocumentReplacementLease>
  >();
  readonly #documentReplacementQuarantines = new Map<
    string,
    DocumentReplacementQuarantine
  >();
  readonly #unsubscribeSurfaceLifecycle: () => void;
  #state: CoordinatorState = "open";
  #disposePromise: Promise<void> | null = null;

  constructor(input: ChromiumTrustedInputCoordinatorInput) {
    this.#input = input;
    this.#unsubscribeSurfaceLifecycle =
      input.surfaces.subscribeTrustedInputLifecycle?.((event) => {
        void this.#enqueue(event.roleId, async () => {
          const state = this.#roleStates.get(event.roleId);
          if (state?.surfaceGeneration === event.generation) {
            if (event.reason === "surface-retired") {
              await this.#input.embeddedInput.clear(event.roleId);
              this.#roleStates.delete(event.roleId);
            } else if (state.hasHeldKeys) {
              state.quarantined = true;
            }
          }
          if (event.reason === "surface-retired") {
            const leases = this.#documentReplacementLeases.get(event.roleId);
            if (leases) {
              for (const [operationId, lease] of leases) {
                if (lease.surfaceGeneration === event.generation) {
                  leases.delete(operationId);
                }
              }
              if (leases.size === 0) {
                this.#documentReplacementLeases.delete(event.roleId);
              }
            }
            const quarantine = this.#documentReplacementQuarantines
              .get(event.roleId);
            if (quarantine?.surfaceGeneration === event.generation) {
              this.#documentReplacementQuarantines.delete(event.roleId);
            }
          }
        }).catch(() => undefined);
      }) ?? (() => undefined);
  }

  execute(request: BrowserActionRequest): Promise<ChromiumNativeTrustedInputReceipt> {
    if (this.#state !== "open") {
      return Promise.reject(inputError(
        "ELECTRON_CHROMIUM_INPUT_DRAINING",
        "The Chromium trusted-input coordinator is draining."
      ));
    }
    validateRequest(request);
    return this.#enqueue(request.roleId, () => this.#executeInLane(request));
  }

  observeMacroKey(
    identity: ChromiumTrustedInputGuardObservationIdentity,
    payload: unknown
  ): boolean {
    return this.#state === "open" &&
      (this.#input.native.observeMacroKey?.(identity, payload) ?? false);
  }

  prepareControlledDocumentReplacement(
    lease: ChromiumTrustedInputDocumentReplacementLease
  ): Promise<void> {
    if (this.#state !== "open") {
      return Promise.reject(inputError(
        "ELECTRON_CHROMIUM_INPUT_DRAINING",
        "The Chromium trusted-input coordinator is draining."
      ));
    }
    requireIdentifier(lease.operationId, "reload operation identity");
    requireIdentifier(lease.roleId, "browser-action role identity");
    requireIdentifier(lease.documentInstanceId, "document instance identity");
    requireSafeInteger(lease.surfaceGeneration, "surface generation", 1);
    requireSafeInteger(lease.inputEpoch, "input epoch");
    const byOperation = this.#documentReplacementLeases.get(lease.roleId) ??
      new Map<string, ChromiumTrustedInputDocumentReplacementLease>();
    const existing = byOperation.get(lease.operationId);
    if (existing && (
      existing.surfaceGeneration !== lease.surfaceGeneration ||
      existing.documentInstanceId !== lease.documentInstanceId ||
      existing.inputEpoch !== lease.inputEpoch
    )) {
      return Promise.reject(inputError(
        "ELECTRON_CHROMIUM_INPUT_RELOAD_CONFLICT",
        "The reload operation already fences another trusted-input document."
      ));
    }
    const retained = existing ?? Object.freeze({ ...lease });
    byOperation.set(lease.operationId, retained);
    this.#documentReplacementLeases.set(lease.roleId, byOperation);
    return this.#enqueue(lease.roleId, () => {
      if (this.#documentReplacementQuarantines.has(lease.roleId)) {
        fail(
          "SYSTEM_TRUSTED_INPUT_QUARANTINED",
          "A submitted document replacement remains quarantined until exact surface retirement."
        );
      }
      if (this.#documentReplacementLeases
        .get(lease.roleId)?.get(lease.operationId) !== retained) {
        fail(
          "ELECTRON_CHROMIUM_INPUT_RELOAD_SUPERSEDED",
          "The trusted-input document replacement was superseded."
        );
      }
      const surface = validateSurface(
        this.#input.surfaces.resolveInputSurface(lease.roleId),
        lease.roleId,
        "normal"
      );
      if (
        surface.surfaceGeneration !== lease.surfaceGeneration ||
        surface.documentInstanceId !== lease.documentInstanceId
      ) {
        fail(
          "ELECTRON_CHROMIUM_INPUT_RELOAD_STALE",
          "The trusted-input reload preparation targets an obsolete document."
        );
      }
      const state = this.#roleStates.get(lease.roleId);
      if (state && state.surfaceGeneration !== lease.surfaceGeneration) {
        fail(
          "ELECTRON_CHROMIUM_INPUT_RELOAD_STALE",
          "The trusted-input lane belongs to another role surface."
        );
      }
    }).catch((error: unknown) => {
      this.supersedeControlledDocumentReplacement(lease, false);
      throw error;
    });
  }

  confirmControlledDocumentReplacementNeutral(
    lease: ChromiumTrustedInputDocumentReplacementLease
  ): Promise<boolean> {
    return this.#enqueue(lease.roleId, () => {
      const byOperation = this.#documentReplacementLeases.get(lease.roleId);
      const current = byOperation?.get(lease.operationId);
      if (!current || !this.#sameDocumentReplacementLease(current, lease)) {
        return false;
      }
      const latest = byOperation && [...byOperation.values()].at(-1);
      if (latest !== current ||
        this.#documentReplacementQuarantines.has(lease.roleId)) return false;
      const surface = validateSurface(
        this.#input.surfaces.resolveInputSurface(lease.roleId),
        lease.roleId,
        "normal"
      );
      const state = this.#roleStates.get(lease.roleId);
      return surface.surfaceGeneration === lease.surfaceGeneration &&
        surface.documentInstanceId === lease.documentInstanceId &&
        (!state || (
          state.surfaceGeneration === lease.surfaceGeneration &&
          !state.quarantined && !state.hasHeldKeys &&
          state.inputEpoch <= lease.inputEpoch
        ));
    });
  }

  resumeControlledDocumentReplacement(
    lease: ChromiumTrustedInputDocumentReplacementLease,
    nextDocumentInstanceId: string
  ): Promise<boolean> {
    requireIdentifier(nextDocumentInstanceId, "replacement document identity");
    return this.#enqueue(lease.roleId, () => {
      const byOperation = this.#documentReplacementLeases.get(lease.roleId);
      const current = byOperation?.get(lease.operationId);
      if (!current || !this.#sameDocumentReplacementLease(current, lease)) {
        return false;
      }
      const latest = byOperation && [...byOperation.values()].at(-1);
      if (latest !== current ||
        this.#documentReplacementQuarantines.has(lease.roleId)) return false;
      const surface = validateSurface(
        this.#input.surfaces.resolveInputSurface(lease.roleId),
        lease.roleId,
        "normal"
      );
      if (
        surface.surfaceGeneration !== lease.surfaceGeneration ||
        surface.documentInstanceId !== nextDocumentInstanceId
      ) return false;
      let state = this.#roleStates.get(lease.roleId);
      if (!state) {
        state = {
          documentInstanceId: nextDocumentInstanceId,
          hasHeldKeys: false,
          heldKeyCodes: new Set(),
          inputEpoch: lease.inputEpoch,
          quarantined: false,
          surfaceGeneration: lease.surfaceGeneration,
          uncertainKeyCodes: new Set(),
          uncertainPointer: null
        };
        this.#roleStates.set(lease.roleId, state);
      }
      if (
        state.surfaceGeneration !== lease.surfaceGeneration ||
        state.quarantined || state.hasHeldKeys ||
        state.inputEpoch > lease.inputEpoch
      ) return false;
      state.inputEpoch = lease.inputEpoch;
      adoptReplacementDocument(state, nextDocumentInstanceId);
      this.#documentReplacementLeases.delete(lease.roleId);
      return true;
    });
  }

  supersedeControlledDocumentReplacement(
    lease: ChromiumTrustedInputDocumentReplacementLease,
    submitted: boolean
  ): boolean {
    const byOperation = this.#documentReplacementLeases.get(lease.roleId);
    const current = byOperation?.get(lease.operationId);
    if (!current || !this.#sameDocumentReplacementLease(current, lease)) {
      return false;
    }
    if (submitted) {
      const state = this.#roleStates.get(lease.roleId);
      if (state) state.quarantined = true;
      this.#documentReplacementQuarantines.set(lease.roleId, Object.freeze({
        operationId: lease.operationId,
        surfaceGeneration: lease.surfaceGeneration
      }));
      return true;
    }
    byOperation!.delete(lease.operationId);
    if (byOperation!.size === 0) {
      this.#documentReplacementLeases.delete(lease.roleId);
    }
    return true;
  }

  retireSurface(roleId: string, surfaceGeneration: number): Promise<boolean> {
    if (this.#state !== "open") {
      return Promise.reject(inputError(
        "ELECTRON_CHROMIUM_INPUT_DRAINING",
        "The Chromium trusted-input coordinator is draining."
      ));
    }
    requireIdentifier(roleId, "browser-action role identity");
    requireSafeInteger(surfaceGeneration, "surface generation", 1);
    return this.#enqueue(roleId, async () => {
      const state = this.#roleStates.get(roleId);
      if (!state || state.surfaceGeneration !== surfaceGeneration) return false;
      if (state.quarantined || state.hasHeldKeys) {
        fail(
          "SYSTEM_TRUSTED_INPUT_INDETERMINATE",
          "The Chromium input surface cannot retire before exact input neutrality."
        );
      }
      await this.#input.embeddedInput.clear(roleId);
      this.#roleStates.delete(roleId);
      return true;
    });
  }

  retireSurfaceForDestruction(
    roleId: string,
    surfaceGeneration: number
  ): Promise<boolean> {
    if (this.#state !== "open") {
      return Promise.reject(inputError(
        "ELECTRON_CHROMIUM_INPUT_DRAINING",
        "The Chromium trusted-input coordinator is draining."
      ));
    }
    requireIdentifier(roleId, "browser-action role identity");
    requireSafeInteger(surfaceGeneration, "surface generation", 1);
    return this.#enqueue(roleId, async () => {
      const state = this.#roleStates.get(roleId);
      const quarantine = this.#documentReplacementQuarantines.get(roleId);
      if (state && state.surfaceGeneration !== surfaceGeneration) return false;
      if (quarantine && quarantine.surfaceGeneration !== surfaceGeneration) {
        return false;
      }
      // Exact destructive retirement is allowed to proceed while the old
      // generation remains quarantined. Its surface-retired event is the only
      // authority that clears the quarantine; no input epoch is resumed here.
      return true;
    });
  }

  resumeAfterDocumentReplacement(
    roleId: string,
    surfaceGeneration: number
  ): Promise<boolean> {
    if (this.#state !== "open") {
      return Promise.reject(inputError(
        "ELECTRON_CHROMIUM_INPUT_DRAINING",
        "The Chromium trusted-input coordinator is draining."
      ));
    }
    requireIdentifier(roleId, "browser-action role identity");
    requireSafeInteger(surfaceGeneration, "surface generation", 1);
    return this.#enqueue(roleId, async () => {
      const state = this.#roleStates.get(roleId);
      if (!state || state.surfaceGeneration !== surfaceGeneration || !state.quarantined) {
        return false;
      }
      const surface = validateSurface(
        this.#input.surfaces.resolveInputSurface(roleId), roleId, "normal"
      );
      if (surface.surfaceGeneration !== surfaceGeneration || surface.documentInstanceId === state.documentInstanceId) return false;
      await this.#input.embeddedInput.clear(roleId);
      state.quarantined = false;
      state.recoveryParentRequestId = undefined;
      state.documentInstanceId = surface.documentInstanceId;
      state.hasHeldKeys = false;
      state.heldKeyCodes.clear();
      state.uncertainKeyCodes.clear();
      state.uncertainPointer = null;
      return true;
    });
  }

  dispose(): Promise<void> {
    if (this.#disposePromise) return this.#disposePromise;
    if (this.#state === "disposed") return Promise.resolve();
    this.#state = "draining";
    this.#unsubscribeSurfaceLifecycle();
    this.#disposePromise = Promise.allSettled([...this.#tails.values()]).then(async () => {
      await Promise.allSettled([...this.#roleStates.keys()].map(
        (roleId) => this.#input.embeddedInput.clear(roleId)
      ));
      this.#tails.clear();
      this.#roleStates.clear();
      this.#documentReplacementLeases.clear();
      this.#documentReplacementQuarantines.clear();
      this.#state = "disposed";
    });
    return this.#disposePromise;
  }

  #enqueue<Value>(roleId: string, operation: () => Promise<Value> | Value): Promise<Value> {
    const previous = this.#tails.get(roleId) ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(operation);
    const tail = result.then(() => undefined, () => undefined);
    this.#tails.set(roleId, tail);
    void tail.finally(() => {
      if (this.#tails.get(roleId) === tail) this.#tails.delete(roleId);
    });
    return result;
  }

  async #executeInLane(
    request: BrowserActionRequest
  ): Promise<ChromiumNativeTrustedInputReceipt> {
    const nowMs = this.#input.nowMs();
    requireSafeInteger(nowMs, "current time", 1);
    if (request.intent === "normal" && nowMs >= request.deadlineMs) {
      fail("BROWSER_ACTION_DEADLINE", "The browser-action deadline expired before submission.");
    }
    if (
      request.intent === "normal" &&
      (this.#documentReplacementLeases.get(request.roleId)?.size ||
        this.#documentReplacementQuarantines.has(request.roleId))
    ) {
      fail(
        "SYSTEM_TRUSTED_INPUT_QUARANTINED",
        "Automatic input is fenced while the Chromium document reloads."
      );
    }
    const surface = validateSurface(
      this.#input.surfaces.resolveInputSurface(request.roleId),
      request.roleId,
      request.intent
    );
    if (request.surfaceGeneration !== undefined &&
      (request.surfaceGeneration !== surface.surfaceGeneration ||
        ((request.intent === "normal" || request.documentInstanceId !== undefined) &&
          request.documentInstanceId !== surface.documentInstanceId))) {
      fail(
        "BROWSER_ACTION_STALE",
        "The browser action belongs to an obsolete Chromium document."
      );
    }
    const preflight = this.#input.preflightAutomaticInputContext;
    if (request.intent === "normal" && preflight) {
      await preflight(
        request.roleId,
        surface.surfaceGeneration
      );
    }
    let state = this.#roleStates.get(request.roleId);
    if (!state) {
      state = {
        documentInstanceId: surface.documentInstanceId,
        inputEpoch: 0,
        surfaceGeneration: surface.surfaceGeneration,
        quarantined: false,
        hasHeldKeys: false,
        heldKeyCodes: new Set(),
        uncertainKeyCodes: new Set(),
        uncertainPointer: null
      };
      this.#roleStates.set(request.roleId, state);
    }
    if (state.surfaceGeneration !== surface.surfaceGeneration ||
      request.inputEpoch < state.inputEpoch) {
      fail("BROWSER_ACTION_STALE", "The browser action belongs to an obsolete input surface or epoch.");
    }
    if (request.inputEpoch > state.inputEpoch) state.inputEpoch = request.inputEpoch;
    if (request.intent === "normal" && state.quarantined) {
      fail(
        "SYSTEM_TRUSTED_INPUT_QUARANTINED",
        "Automatic input is disabled for this role until its surface is restarted."
      );
    }
    if (state.documentInstanceId !== surface.documentInstanceId) {
      // An unproven press always quarantines; without that, the pointer is a held drag.
      if (state.quarantined || state.hasHeldKeys || state.uncertainKeyCodes.size) {
        fail("SYSTEM_TRUSTED_INPUT_QUARANTINED", "The original input document has not been retired by recovery.");
      }
      adoptReplacementDocument(state, surface.documentInstanceId);
    }
    if (request.action.type === "neutralizeInput") {
      if (request.intent !== "cleanup") {
        fail(
          "ELECTRON_CHROMIUM_INPUT_INVALID",
          "Input neutralization must be issued as a cleanup action."
        );
      }
      return this.#neutralizeInLane(request, surface, state);
    }
    if (request.action.type === "key" || request.action.type === "reassertHeldKeys") {
      try {
        const result = await executeChromiumTrustedKeySequence({
          request,
          surfaceGeneration: surface.surfaceGeneration,
          platform: this.#input.platform,
          core: this.#input.embeddedInput,
          dispatch: (nativeRequest) => this.#dispatchNative(nativeRequest),
          nowMs: this.#input.nowMs
        });
        state.hasHeldKeys = result.hasHeldKeys;
        if (result.confirmedEffects.length > 0 || !result.hasHeldKeys) state.heldKeyCodes = new Set(result.activeCodes);
        for (const effect of result.confirmedEffects) {
          if (effect.phase === "keyUp") state.uncertainKeyCodes.delete(effect.code);
        }
        const neutral = result.receipt.confirmedInputNeutrality &&
          state.uncertainKeyCodes.size === 0 && state.uncertainPointer === null;
        if (request.intent === "cleanup" && neutral) {
          state.quarantined = false;
          state.recoveryParentRequestId = undefined;
          this.#input.onRecoveryProof?.(Object.freeze({
            kind: "cleanup-neutral",
            requestId: request.requestId,
            roleId: request.roleId,
            inputEpoch: request.inputEpoch,
            surfaceGeneration: surface.surfaceGeneration
          }));
        }
        // A Core rollback can make release a no-op. That says nothing about
        // an earlier submitted effect whose native delivery remains unknown.
        if (request.intent === "cleanup" && state.quarantined && !neutral) {
          fail("SYSTEM_TRUSTED_INPUT_INDETERMINATE", "Cleanup did not prove release of every uncertain input.");
        }
        return Object.freeze({ ...result.receipt, confirmedInputNeutrality: neutral });
      } catch (error) {
        if (error instanceof ChromiumTrustedInputSequenceFailure) {
          state.quarantined ||= error.quarantine;
          if (error.quarantine) {
            state.recoveryParentRequestId ??= request.requestId;
            for (const code of state.heldKeyCodes) state.uncertainKeyCodes.add(code);
            for (const edge of error.possiblyAppliedEdges) {
              if (edge.phase === "rawKeyDown") state.uncertainKeyCodes.add(edge.code);
            }
            if (request.action.type === "key" && request.action.code) {
              state.uncertainKeyCodes.add(request.action.code);
            }
          }
          for (const code of error.confirmedReleaseCodes) state.uncertainKeyCodes.delete(code);
          if (error.confirmedInputNeutrality && state.uncertainKeyCodes.size === 0 &&
              state.uncertainPointer === null) {
            state.hasHeldKeys = false;
            state.heldKeyCodes.clear();
            state.uncertainKeyCodes.clear();
            this.#input.onRecoveryProof?.(Object.freeze({
              kind: "cleanup-neutral",
              requestId: request.requestId,
              roleId: request.roleId,
              inputEpoch: request.inputEpoch + 1,
              surfaceGeneration: surface.surfaceGeneration
            }));
          }
          if (state.quarantined && error.confirmedInputNeutrality &&
              (state.uncertainKeyCodes.size > 0 || state.uncertainPointer !== null)) {
            throw new ChromiumTrustedInputSequenceFailure(
              "SYSTEM_TRUSTED_INPUT_INDETERMINATE", error.message, true,
              { actionIndeterminate: true, possiblyAppliedEdges: [], confirmedInputNeutrality: false }
            );
          }
        }
        throw error;
      }
    }
    const { action } = request;
    // No button is held here, so a move would drag nothing and a release has
    // nothing to release: the press never landed or its document is gone.
    const dragEnded = action.type === "pointer" && action.phase !== "down" &&
      !state.quarantined && state.uncertainPointer === null;
    if (dragEnded && action.phase === "move") {
      fail(
        "BROWSER_ACTION_STALE",
        "The drag no longer holds a button because its page was replaced or its input was released."
      );
    }
    const nativeRequest: ChromiumNativeTrustedInputRequest = Object.freeze({
      requestId: request.requestId,
      roleId: request.roleId,
      inputEpoch: request.inputEpoch,
      intent: request.intent,
      scheduledAtMs: request.scheduledAtMs,
      deadlineMs: request.deadlineMs,
      surfaceGeneration: surface.surfaceGeneration,
      expectedInputNeutralityBefore: !state.hasHeldKeys,
      expectedInputNeutralityAfter: !state.hasHeldKeys,
      action
    });
    let receipt: ChromiumNativeTrustedInputReceipt;
    try {
      receipt = dragEnded
        ? this.#appliedReceipt(request, surface, !state.hasHeldKeys)
        : await this.#dispatchNative(nativeRequest);
    } catch (error) {
      state.quarantined = true;
      if (isPressablePointerAction(request.action)) state.uncertainPointer = request.action;
      throw error;
    }
    if (receipt.status === "applied") {
      if (request.action.type === "pointer") {
        state.uncertainPointer = request.action.phase === "up" ? null : request.action;
      }
      if (request.intent === "cleanup" && state.quarantined &&
          (state.uncertainKeyCodes.size > 0 || state.uncertainPointer !== null)) {
        fail("SYSTEM_TRUSTED_INPUT_INDETERMINATE", "Cleanup did not prove release of every uncertain input.");
      }
      if (request.intent === "cleanup" && receipt.confirmedInputNeutrality &&
          state.uncertainKeyCodes.size === 0 && state.uncertainPointer === null) {
        state.quarantined = false;
        state.recoveryParentRequestId = undefined;
        this.#input.onRecoveryProof?.(Object.freeze({
          kind: "cleanup-neutral",
          requestId: request.requestId,
          roleId: request.roleId,
          inputEpoch: request.inputEpoch,
          surfaceGeneration: surface.surfaceGeneration
        }));
      }
      return receipt;
    }
    if (receipt.status === "indeterminate" || !receipt.confirmedInputNeutrality) {
      state.quarantined = true;
      if (isPressablePointerAction(request.action)) state.uncertainPointer = request.action;
      fail(
        "SYSTEM_TRUSTED_INPUT_INDETERMINATE",
        receipt.errorMessage ?? "Native input completion is indeterminate."
      );
    }
    if (receipt.status === "superseded") {
      fail("BROWSER_ACTION_STALE", receipt.errorMessage!);
    }
    fail(receipt.errorCode!, receipt.errorMessage!);
  }

  async #neutralizeInLane(
    request: BrowserActionRequest,
    surface: ChromiumTrustedInputSurfaceIdentity,
    state: RoleLaneState
  ): Promise<ChromiumNativeTrustedInputReceipt> {
    const codes = [...new Set([
      ...state.heldKeyCodes,
      ...state.uncertainKeyCodes
    ])].sort((left, right) => {
      const leftModifier = /^(Alt|Control|Meta|Shift)/u.test(left);
      const rightModifier = /^(Alt|Control|Meta|Shift)/u.test(right);
      return Number(leftModifier) - Number(rightModifier) || left.localeCompare(right);
    });
    let activeCodes = [...codes];
    try {
      for (const [index, code] of codes.entries()) {
        const nextActiveCodes = activeCodes.filter(candidate => candidate !== code);
        const nativeRequest: ChromiumNativeTrustedInputRequest = Object.freeze({
          requestId: `${request.requestId}:key:${index + 1}`,
          parentRequestId: state.recoveryParentRequestId,
          roleId: request.roleId,
          inputEpoch: request.inputEpoch,
          intent: "cleanup",
          scheduledAtMs: request.scheduledAtMs,
          deadlineMs: request.deadlineMs,
          surfaceGeneration: surface.surfaceGeneration,
          expectedInputNeutralityBefore: activeCodes.length === 0,
          expectedInputNeutralityAfter:
            nextActiveCodes.length === 0 && state.uncertainPointer === null,
          action: {
            type: "key",
            phase: "release",
            key: code,
            code,
            modifiers: [],
            exactModifierCodes: [],
            modifierOwnership: "synthetic",
            ownerId: `input-recovery:${request.requestId}`
          } satisfies Extract<BrowserAction, { type: "key" }>,
          keyEffect: {
            phase: "keyUp" as const,
            code,
            activeCodesBefore: [...activeCodes],
            activeCodes: [...nextActiveCodes],
            autoRepeat: false,
            suppressShortcut: true
          },
          physicalModifierCodes: []
        });
        const receipt = await this.#dispatchNative(nativeRequest);
        if (receipt.status !== "applied") {
          fail(
            "SYSTEM_TRUSTED_INPUT_INDETERMINATE",
            receipt.errorMessage ?? "A recovery key release was not applied."
          );
        }
        activeCodes = nextActiveCodes;
        state.uncertainKeyCodes.delete(code);
        state.heldKeyCodes.delete(code);
        state.hasHeldKeys = state.heldKeyCodes.size > 0;
      }
      if (state.uncertainPointer) {
        const action = state.uncertainPointer;
        const nativeRequest: ChromiumNativeTrustedInputRequest = Object.freeze({
          requestId: `${request.requestId}:pointer-release`,
          roleId: request.roleId,
          inputEpoch: request.inputEpoch,
          intent: "cleanup",
          scheduledAtMs: request.scheduledAtMs,
          deadlineMs: request.deadlineMs,
          surfaceGeneration: surface.surfaceGeneration,
          expectedInputNeutralityBefore: false,
          expectedInputNeutralityAfter: true,
          action,
          pointerReleaseOnly: true
        });
        const receipt = await this.#dispatchNative(nativeRequest);
        if (receipt.status !== "applied" || !receipt.confirmedInputNeutrality) {
          fail(
            "SYSTEM_TRUSTED_INPUT_INDETERMINATE",
            receipt.errorMessage ?? "A recovery pointer release was not applied."
          );
        }
        state.uncertainPointer = null;
      }
      await this.#input.embeddedInput.clear(request.roleId);
      state.inputEpoch = request.inputEpoch;
      state.quarantined = false;
      state.recoveryParentRequestId = undefined;
      state.hasHeldKeys = false;
      state.heldKeyCodes.clear();
      state.uncertainKeyCodes.clear();
      state.uncertainPointer = null;
      return this.#appliedReceipt(request, surface, true);
    } catch (error) {
      state.quarantined = true;
      throw error;
    }
  }

  #appliedReceipt(
    request: BrowserActionRequest,
    surface: ChromiumTrustedInputSurfaceIdentity,
    confirmedInputNeutrality: boolean
  ): ChromiumNativeTrustedInputReceipt {
    return Object.freeze({
      requestId: request.requestId,
      roleId: request.roleId,
      inputEpoch: request.inputEpoch,
      surfaceGeneration: surface.surfaceGeneration,
      status: "applied" as const,
      completedAtMs: this.#input.nowMs(),
      errorCode: null,
      errorMessage: null,
      confirmedInputNeutrality
    });
  }

  async #dispatchNative(
    nativeRequest: ChromiumNativeTrustedInputRequest
  ): Promise<ChromiumNativeTrustedInputReceipt> {
    const receipt: unknown = await this.#input.native.dispatch(nativeRequest);
    const observedAtMs = this.#input.nowMs();
    requireSafeInteger(observedAtMs, "native receipt observation time", 1);
    if (!receiptMatches(receipt, nativeRequest, observedAtMs)) {
      fail(
        "SYSTEM_TRUSTED_INPUT_INDETERMINATE",
        "The native input adapter returned an invalid or mismatched terminal receipt."
      );
    }
    if (nativeRequest.intent === "normal" && observedAtMs >= nativeRequest.deadlineMs) {
      fail(
        "SYSTEM_TRUSTED_INPUT_INDETERMINATE",
        "The native input receipt arrived after the declared deadline."
      );
    }
    return Object.freeze({ ...receipt });
  }

  #sameDocumentReplacementLease(
    left: ChromiumTrustedInputDocumentReplacementLease,
    right: ChromiumTrustedInputDocumentReplacementLease
  ): boolean {
    return left.operationId === right.operationId &&
      left.roleId === right.roleId &&
      left.surfaceGeneration === right.surfaceGeneration &&
      left.documentInstanceId === right.documentInstanceId &&
      left.inputEpoch === right.inputEpoch;
  }
}
