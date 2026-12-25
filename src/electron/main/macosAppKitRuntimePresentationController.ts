import { RionBridgeError } from "../ipc/errors";
import type {
  ChromiumRuntimeWindowPresentationRequest
} from "./chromiumRuntimeFullscreenToolbar";
import type { ChromiumRuntimeHostProjection } from "./chromiumRuntimeHostPorts";
import type { MacosAppKitBaseWindowPort } from "./macosAppKitRuntimePorts";
import { deferred, type Deferred } from "./macosAppKitRuntimeHostSupport";

interface MacosAppKitRuntimePresentationFence {
  readonly current: boolean;
  readonly topologyRevision: number;
  readonly windowGeneration: number;
  readonly windowId: string;
}

interface PendingPresentation {
  readonly completion: Deferred<ChromiumRuntimeHostProjection>;
  readonly request: ChromiumRuntimeWindowPresentationRequest;
  submitted: boolean;
  readonly initial?: {
    readonly readProjection: () => ChromiumRuntimeHostProjection;
    readonly requireCurrent: () => void;
    acknowledged: boolean;
  };
}

export interface MacosAppKitRuntimePresentationControllerInput {
  readonly native: Pick<
    MacosAppKitBaseWindowPort,
    "isDestroyed" | "isFullScreen" | "isMaximized" | "isMinimized" |
    "isVisible" | "setFullScreen" | "maximize"
  >;
  readonly prepareFullscreen: (fullscreen: boolean) => void;
  readonly readFence: () => MacosAppKitRuntimePresentationFence;
  readonly readProjection: () => ChromiumRuntimeHostProjection;
  /** Pending while a closed host's fullscreen Space is still leaving. */
  readonly readSpaceDeparture: () => Promise<void> | null;
}

function presentationError(code: string, message: string): RionBridgeError {
  return new RionBridgeError({ code, message });
}

function nativePresentation(
  native: MacosAppKitRuntimePresentationControllerInput["native"]
): ChromiumRuntimeWindowPresentationRequest["presentation"] {
  return native.isFullScreen()
    ? "fullscreen"
    : native.isMaximized() ? "maximized" : "normal";
}

/**
 * Event-bound normal/fullscreen lane for the retained AppKit host.
 *
 * A programmatic transition consumes its exact native placement callback as
 * the acknowledgement for the requesting Rust effect. Native traffic-light
 * and menu transitions have no pending request and remain ordinary AppKit
 * events, so AppKit stays the presentation source for those user actions.
 */
export class MacosAppKitRuntimePresentationController {
  readonly #input: MacosAppKitRuntimePresentationControllerInput;
  #pending: PendingPresentation | null = null;
  #awaitingCoreProjection: ChromiumRuntimeWindowPresentationRequest | null = null;

  constructor(input: MacosAppKitRuntimePresentationControllerInput) {
    this.#input = input;
  }

  /** Core already owns this staged mode; no later mode-commit revision is due. */
  setInitialPresentation(
    request: ChromiumRuntimeWindowPresentationRequest,
    readProjection = this.#input.readProjection,
    requireCurrent: () => void = () => undefined
  ): Promise<ChromiumRuntimeHostProjection> {
    if (request.presentation !== "fullscreen" && request.presentation !== "maximized") {
      return Promise.reject(presentationError("ELECTRON_MACOS_APPKIT_PRESENTATION_INVALID",
        "Initial AppKit presentation requires a staged fullscreen or maximized mode."));
    }
    try {
      requireCurrent();
      this.#requireInitialFence(request);
      if (this.#pending || this.#awaitingCoreProjection) {
        throw presentationError("ELECTRON_MACOS_APPKIT_PRESENTATION_BUSY",
          "Another event-bound AppKit presentation request is still active.");
      }
      const current = nativePresentation(this.#input.native);
      // A staged normal frame that already fills the work area is reported by
      // AppKit as zoomed. That is exactly a staged maximized mode (and a valid
      // start for fullscreen), so it never counts as a foreign mode change.
      if (current === request.presentation) {
        return Promise.resolve(this.#verifiedProjection(request, readProjection));
      }
      if (current === "fullscreen") {
        throw presentationError("ELECTRON_MACOS_APPKIT_PRESENTATION_READBACK_MISMATCH",
          "The staged AppKit host changed mode before its owned native submission.");
      }
    } catch (error) {
      return Promise.reject(error);
    }
    const pending: PendingPresentation = {
      completion: deferred<ChromiumRuntimeHostProjection>(),
      request: Object.freeze({ ...request }),
      submitted: false,
      initial: { readProjection, requireCurrent, acknowledged: false }
    };
    this.#pending = pending;
    this.#afterSpaceDeparture(pending, () => this.#submitInitial(pending));
    return pending.completion.promise;
  }

  #submitInitial(pending: PendingPresentation): void {
    const fullscreen = pending.request.presentation === "fullscreen";
    try {
      this.#requireInitialPending(pending);
      // AppKit may already have entered the mode while the Space was leaving.
      if (!pending.initial!.acknowledged) {
        if (fullscreen) this.#input.prepareFullscreen(true);
        this.#requireInitialPending(pending);
        if (fullscreen) this.#input.native.setFullScreen(true);
        else this.#input.native.maximize();
      }
      pending.submitted = true;
      if (pending.initial!.acknowledged) this.#completePlacement(pending);
    } catch (error) {
      // Unknown native delivery never authorizes a compensating fullscreen exit.
      this.#rejectPending(pending, error);
    }
  }

  setPresentation(
    request: ChromiumRuntimeWindowPresentationRequest
  ): Promise<ChromiumRuntimeHostProjection> {
    const fence = this.#input.readFence();
    const supersedesAwaiting = this.#supersedesAwaitingProjection(request);
    if (
      request.presentation === "maximized" ||
      !(["normal", "fullscreen"] as const).includes(request.presentation)
    ) {
      return Promise.reject(presentationError(
        "ELECTRON_MACOS_APPKIT_PRESENTATION_INVALID",
        "The retained AppKit host supports normal and fullscreen presentation only."
      ));
    }
    if (!this.#matchesAdmissionFence(request, fence, supersedesAwaiting)) {
      return Promise.reject(presentationError(
        "ELECTRON_MACOS_APPKIT_PRESENTATION_FENCE_STALE",
        "The AppKit presentation request lost its exact Core and native host fence."
      ));
    }
    if (this.#pending) {
      return Promise.reject(presentationError(
        "ELECTRON_MACOS_APPKIT_PRESENTATION_BUSY",
        "Another event-bound AppKit presentation request is still active."
      ));
    }
    const admittedRequest = Object.freeze({ ...request });
    if (nativePresentation(this.#input.native) === admittedRequest.presentation) {
      try {
        const projection = this.#verifiedProjection(admittedRequest);
        if (supersedesAwaiting) {
          this.#awaitingCoreProjection = admittedRequest;
        }
        return Promise.resolve(projection);
      } catch (error) {
        return Promise.reject(error);
      }
    }
    this.#awaitingCoreProjection = null;

    const pending: PendingPresentation = {
      completion: deferred<ChromiumRuntimeHostProjection>(),
      request: admittedRequest,
      submitted: false
    };
    this.#pending = pending;
    this.#afterSpaceDeparture(pending, () => {
      if (this.#matchesAdmissionFence(admittedRequest, this.#input.readFence(), supersedesAwaiting)) {
        this.#submitOrdinary(pending);
      } else {
        this.#rejectPending(pending, presentationError(
          "ELECTRON_MACOS_APPKIT_PRESENTATION_FENCE_STALE",
          "The AppKit presentation request lost its exact Core and native host fence."
        ));
      }
    });
    return pending.completion.promise;
  }

  #submitOrdinary(pending: PendingPresentation): void {
    const fullscreen = pending.request.presentation === "fullscreen";
    try {
      if (fullscreen) this.#input.prepareFullscreen(true);
      this.#input.native.setFullScreen(fullscreen);
      pending.submitted = true;
    } catch (error) {
      this.#pending = null;
      if (fullscreen) {
        try {
          this.#input.prepareFullscreen(false);
        } catch {
          pending.completion.reject(presentationError(
            "ELECTRON_MACOS_APPKIT_PRESENTATION_COMPENSATION_FAILED",
            "The AppKit fullscreen submission could not restore its native chrome."
          ));
          return;
        }
      }
      pending.completion.reject(error);
    }
  }

  /** Submits once, and only when no closed host's fullscreen Space is leaving. */
  #afterSpaceDeparture(pending: PendingPresentation, submit: () => void): void {
    const departure = pending.request.presentation === "fullscreen"
      ? this.#input.readSpaceDeparture()
      : null;
    if (!departure) {
      submit();
      return;
    }
    void departure.then(() => {
      if (this.#pending === pending) this.#afterSpaceDeparture(pending, submit);
    });
  }

  /**
   * AppKit refused the submitted entry and already restored the window, so the
   * request ends here. It is never submitted again.
   */
  observeFullscreenEntryFailure(): void {
    const pending = this.#pending;
    if (!pending?.submitted || pending.request.presentation !== "fullscreen") return;
    this.#rejectPending(pending, presentationError(
      "ELECTRON_MACOS_APPKIT_FULLSCREEN_ENTRY_REJECTED",
      "macOS refused to enter fullscreen for the AppKit runtime window."
    ));
  }

  /** Claims programmatic placement callbacks for the requesting Core effect. */
  observeWindowPlacement(
    capturedPresentation: ChromiumRuntimeWindowPresentationRequest["presentation"] | null
  ): boolean {
    if (this.#awaitingCoreProjection) return true;
    const pending = this.#pending;
    if (!pending) return false;
    if (pending.initial) {
      try { this.#requireInitialPending(pending); }
      catch (error) { this.#rejectPending(pending, error); return true; }
    }
    if (capturedPresentation !== pending.request.presentation ||
        nativePresentation(this.#input.native) !== pending.request.presentation) {
      return true;
    }
    if (pending.initial && !pending.submitted) {
      pending.initial.acknowledged = true;
      return true;
    }
    this.#completePlacement(pending);
    return true;
  }

  #completePlacement(pending: PendingPresentation): void {
    if (this.#pending !== pending) return;
    try {
      if (pending.initial) this.#requireInitialPending(pending);
      const projection = this.#verifiedProjection(
        pending.request, pending.initial?.readProjection
      );
      if (pending.initial) this.#requireInitialPending(pending);
      this.#pending = null;
      this.#awaitingCoreProjection = pending.initial ? null : pending.request;
      pending.completion.resolve(projection);
    } catch (error) {
      this.#rejectPending(pending, error);
    }
  }

  suppressWindowStateEvent(): boolean {
    return this.#pending !== null || this.#awaitingCoreProjection !== null;
  }

  coreProjectionApplied(input: Readonly<{
    topologyRevision: number;
    windowGeneration: number;
    windowId: string;
  }>): void {
    const pending = this.#pending;
    if (pending?.initial && input.windowId === pending.request.windowId && (
      input.windowGeneration !== pending.request.windowGeneration ||
      input.topologyRevision !== pending.request.topologyRevision
    )) {
      this.#rejectPending(pending, presentationError(
        "ELECTRON_MACOS_APPKIT_PRESENTATION_FENCE_STALE",
        "A newer Core projection superseded initial AppKit presentation."
      ));
    }
    const awaiting = this.#awaitingCoreProjection;
    if (
      !awaiting || input.windowId !== awaiting.windowId ||
      input.windowGeneration !== awaiting.windowGeneration ||
      !Number.isSafeInteger(input.topologyRevision) ||
      input.topologyRevision <= awaiting.topologyRevision ||
      nativePresentation(this.#input.native) !== awaiting.presentation
    ) {
      return;
    }
    this.#awaitingCoreProjection = null;
  }

  close(error: unknown = presentationError(
    "ELECTRON_MACOS_APPKIT_PRESENTATION_CLOSED",
    "The AppKit runtime host closed before presentation terminalized."
  )): void {
    const pending = this.#pending;
    this.#awaitingCoreProjection = null;
    if (!pending) return;
    this.#pending = null;
    pending.completion.reject(error);
  }

  #matchesAdmissionFence(
    request: ChromiumRuntimeWindowPresentationRequest,
    fence: MacosAppKitRuntimePresentationFence,
    supersedesAwaiting: boolean
  ): boolean {
    const exactCurrentFence = request.topologyRevision === fence.topologyRevision;
    const compensationFence = supersedesAwaiting &&
      request.topologyRevision >= fence.topologyRevision;
    return fence.current && !this.#input.native.isDestroyed() &&
      request.windowId === fence.windowId &&
      request.windowGeneration === fence.windowGeneration &&
      (exactCurrentFence || compensationFence) &&
      Number.isSafeInteger(request.windowGeneration) &&
      request.windowGeneration > 0 &&
      Number.isSafeInteger(request.topologyRevision) &&
      request.topologyRevision > 0;
  }

  #requireInitialFence(request: ChromiumRuntimeWindowPresentationRequest): void {
    if (!this.#matchesAdmissionFence(request, this.#input.readFence(), false) ||
        !this.#input.native.isVisible() || this.#input.native.isMinimized()) {
      throw presentationError("ELECTRON_MACOS_APPKIT_PRESENTATION_FENCE_STALE",
        "Initial AppKit presentation lost its exact visible Core-owned host.");
    }
  }

  #requireInitialPending(pending: PendingPresentation): void {
    if (this.#pending !== pending) {
      throw presentationError("ELECTRON_MACOS_APPKIT_PRESENTATION_FENCE_STALE",
        "The initial AppKit presentation request no longer owns its native lane.");
    }
    pending.initial!.requireCurrent();
    this.#requireInitialFence(pending.request);
  }

  #supersedesAwaitingProjection(
    request: ChromiumRuntimeWindowPresentationRequest
  ): boolean {
    const awaiting = this.#awaitingCoreProjection;
    return awaiting !== null &&
      request.windowId === awaiting.windowId &&
      request.windowGeneration === awaiting.windowGeneration &&
      request.topologyRevision > awaiting.topologyRevision;
  }

  #verifiedProjection(
    request: ChromiumRuntimeWindowPresentationRequest,
    readProjection = this.#input.readProjection
  ): ChromiumRuntimeHostProjection {
    const projection = readProjection();
    if (projection.presentation !== request.presentation) {
      throw presentationError(
        "ELECTRON_MACOS_APPKIT_PRESENTATION_READBACK_MISMATCH",
        "The AppKit presentation event completed without its exact native readback."
      );
    }
    return projection;
  }

  #rejectPending(pending: PendingPresentation, error: unknown): void {
    if (this.#pending !== pending) return;
    this.#pending = null;
    pending.completion.reject(error);
  }
}
