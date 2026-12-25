import { preserveChromiumFunctionKeyInput } from "./chromiumFunctionKeyInput";
import { observeChromiumSurfaceAudibility } from "./chromiumSurfaceAudibility";
import { ChromiumWorkspaceWebNavigation, type WorkspaceWebFailureSource } from "./chromiumWorkspaceWebNavigation";
import { createTransparentRuntimeView } from "./transparentRuntimeView";
import { observeWorkspaceStartPage } from "./workspaceStartPage";
import { isWorkspaceStartUrl } from "../../shared/workspaceStartPage";
import type { GlobalWebProfilePathsRecord } from "../../shared/generated";
import { RionBridgeError } from "../ipc/errors";
import type {
  ChromiumGlobalWebSurfaceLease
} from "./chromiumGlobalWebSessionRegistry";
import type {
  ChromiumRoleSurfaceBounds,
  ChromiumRoleSurfaceEvent,
  ChromiumRoleSurfaceEventMap,
  ChromiumRoleSurfaceParentPort,
  ChromiumRoleSurfaceWebContentsPort,
  ChromiumRoleWebContentsViewPort,
  ChromiumWebContentsViewFactoryPort
} from "./chromiumRoleSurfacePorts";
import { buildUnprivilegedRemoteContentWebPreferences } from "./security";
import { hasChromiumWindowOpenPostBody } from "./chromiumPopupPorts";
import type {
  ChromiumPopupOwnerLifecyclePort,
  ChromiumWindowOpenDetails
} from "./chromiumPopupPorts";
import { ChromiumPageZoom } from "./chromiumZoomFactor";

type RegistryState = "open" | "draining" | "disposed";
type SurfaceState =
  | "opening"
  | "active"
  | "load-failed"
  | "closing"
  | "quarantined";

const MAX_GLOBAL_WEB_SURFACES = 512;
const SAME_SURFACE_WINDOW_OPEN_DISPOSITIONS = new Set([
  "default",
  "foreground-tab",
  "background-tab"
]);

export interface ChromiumGlobalWebSurfaceSessionOwnerPort {
  acquireSurface: (
    surfaceId: string,
    surfaceGeneration: number,
    profile: GlobalWebProfilePathsRecord
  ) => ChromiumGlobalWebSurfaceLease;
  releaseSurface: (lease: ChromiumGlobalWebSurfaceLease) => Promise<boolean>;
  dispose: () => Promise<void>;
}

export interface ChromiumGlobalWebNativeAttachmentInput {
  readonly surfaceId: string;
  readonly generation: number;
  readonly parent: ChromiumRoleSurfaceParentPort;
  readonly isCancelled: () => boolean;
  readonly attach: () => void;
  readonly detach: () => void;
}

/**
 * macOS implements this on the same per-AppKit-host FIFO as trusted role
 * capture. It deliberately does not grant a workspace Web surface background
 * trusted-input ownership. Windows does not need an attachment adapter.
 */
export interface ChromiumGlobalWebNativeAttachmentPort {
  attachNonInputSurface: (
    input: ChromiumGlobalWebNativeAttachmentInput
  ) => Promise<void>;
  detachNonInputSurface: (
    surfaceId: string,
    generation: number,
    parent: ChromiumRoleSurfaceParentPort
  ) => Promise<void>;
}

export interface CreateChromiumGlobalWebSurfaceInput {
  /** Native attachment precedes navigation readiness; never called on a retired handle. */
  readonly onAttached?: () => void;
  readonly onAudibleChange?: (audible: boolean) => void;
  readonly attemptGeneration: string;
  readonly surfaceId: string;
  readonly slotId: string;
  readonly generation: number;
  readonly profile: GlobalWebProfilePathsRecord;
  readonly parent: ChromiumRoleSurfaceParentPort;
  readonly tabId: string;
  readonly windowGeneration: number;
  readonly windowId: string;
  readonly url: string;
  readonly bounds: ChromiumRoleSurfaceBounds;
  readonly visible: boolean;
  readonly zoomFactor: number;
  readonly audioMuted: boolean;
  /** Exact Chromium HTML-fullscreen event projected by the paired host owner. */
  readonly onContainedFullscreenChange?: (fullscreen: boolean) => void;
  readonly onNavigationChange?: (evidence: ChromiumGlobalWebSurfaceRuntimeEvidence) => void;
  readonly onNavigationCommitted?: (commit: ChromiumWorkspaceWebNavigationCommit) => void;
}

export interface ChromiumWorkspaceWebNavigationCommit {
  readonly attemptGeneration: string;
  readonly surfaceGeneration: number;
  readonly surfaceId: string;
  readonly slotId: string;
  readonly tabId: string;
  readonly url: string;
  readonly windowGeneration: number;
  readonly windowId: string;
}

export interface ChromiumGlobalWebActiveMainFrameFailure {
  readonly attemptGeneration: string;
  readonly errorCode: number;
  readonly source?: WorkspaceWebFailureSource;
  readonly networkError?: string;
  readonly surfaceGeneration: number;
  readonly surfaceId: string;
  readonly tabId: string;
  readonly validatedUrl: string;
  readonly windowGeneration: number;
  readonly windowId: string;
}

export interface ChromiumGlobalWebActiveMainFrameFailurePort {
  report: (failure: ChromiumGlobalWebActiveMainFrameFailure) => void;
}

/** The window that owns an exact Web surface now; a tab move changes it. */
export type ChromiumWorkspaceWebCurrentWindow = (
  surfaceId: string,
  surfaceGeneration: number
) => Readonly<{ windowId: string; windowGeneration: number }> | null;

export interface ChromiumWorkspaceWebNavigationCommitPort {
  report: (commit: ChromiumWorkspaceWebNavigationCommit) => void;
  drain: () => Promise<void>;
}

export interface ChromiumGlobalWebSurfaceHandle {
  readonly surfaceId: string;
  readonly slotId: string;
  readonly generation: number;
  readonly parentId: number;
  readonly url: string;
}

export interface ChromiumGlobalWebSurfaceRuntimeEvidence {
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly contentProfilePath: string;
  readonly currentUrl: string;
  readonly loading: boolean;
  readonly errorCode?: number;
  /** Internal identity fence used to prove the local chrome shell is isolated. */
  readonly contentSession: ChromiumGlobalWebSurfaceLease["session"];
}

interface ChromiumNavigationHistoryPort {
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  goBack: () => void;
  goForward: () => void;
}

type NavigableGlobalWebContents = ChromiumRoleSurfaceWebContentsPort & Readonly<{
  navigationHistory: ChromiumNavigationHistoryPort;
  reload: () => void;
}>;

interface Deferred<Value> {
  readonly promise: Promise<Value>;
  readonly resolve: (value: Value) => void;
  readonly reject: (error: unknown) => void;
}

interface SurfaceListeners {
  readonly beforeInputEvent: ChromiumRoleSurfaceEventMap["before-input-event"];
  readonly didCreateWindow: ChromiumRoleSurfaceEventMap["did-create-window"];
  readonly didStartNavigation: ChromiumRoleSurfaceEventMap["did-start-navigation"];
  readonly didFinishLoad: () => void;
  readonly didFailProvisionalLoad: ChromiumRoleSurfaceEventMap["did-fail-load"];
  readonly didRedirectNavigation: ChromiumRoleSurfaceEventMap["did-redirect-navigation"];
  readonly renderProcessGone: ChromiumRoleSurfaceEventMap["render-process-gone"];
  readonly didNavigate: ChromiumRoleSurfaceEventMap["did-navigate"];
  readonly didNavigateInPage: ChromiumRoleSurfaceEventMap["did-navigate-in-page"];
  readonly didFailLoad: ChromiumRoleSurfaceEventMap["did-fail-load"];
  readonly didStopLoading: ChromiumRoleSurfaceEventMap["did-stop-loading"];
  readonly enteredHtmlFullscreen: () => void;
  readonly leftHtmlFullscreen: () => void;
  readonly destroyed: () => void;
  readonly willAttachWebview: (event: ChromiumRoleSurfaceEvent) => void;
  readonly willNavigate: (
    event: ChromiumRoleSurfaceEvent,
    url: string
  ) => void;
  readonly willRedirect: ChromiumRoleSurfaceEventMap["will-redirect"];
}

interface SurfaceRecord {
  readonly attemptGeneration: string;
  readonly surfaceId: string;
  readonly slotId: string;
  readonly generation: number;
  readonly tabId: string;
  readonly windowGeneration: number;
  readonly windowId: string;
  readonly initialUrl: string;
  readonly navigation: ChromiumWorkspaceWebNavigation;
  readonly sessionLease: ChromiumGlobalWebSurfaceLease;
  readonly view: ChromiumRoleWebContentsViewPort;
  readonly contents: ChromiumRoleSurfaceWebContentsPort;
  readonly creation: Deferred<ChromiumGlobalWebSurfaceHandle>;
  readonly webContentsDestroyed: Deferred<void>;
  readonly destruction: Deferred<void>;
  parent: ChromiumRoleSurfaceParentPort;
  listeners: SurfaceListeners;
  state: SurfaceState;
  attached: boolean;
  destroyed: boolean;
  loadSettled: boolean;
  readonly zoom: ChromiumPageZoom;
  initialDocument: "none" | "committed" | "stopped";
  nativeAttachmentSettlement: Promise<void> | null;
  nativeRetirement: Promise<void> | null;
  closePromise: Promise<boolean> | null;
  releasePromise: Promise<boolean> | null;
  terminalObservation: Promise<void> | null;
  terminalFailure: unknown | null;
  nativeAttachmentRetired: boolean;
  activeFailureReported: boolean;
  windowOpenNavigationLane: Promise<void>;
}

interface GlobalWebNetworkErrorDetails {
  readonly error: string;
  readonly resourceType: string;
  readonly url: string;
  readonly webContents?: object;
  readonly webContentsId?: number;
}

interface GlobalWebNetworkFailureSessionPort {
  readonly webRequest: Readonly<{
    onErrorOccurred: (
      listener: ((details: GlobalWebNetworkErrorDetails) => void) | null
    ) => void;
  }>;
}

interface ParentOwner {
  readonly parent: ChromiumRoleSurfaceParentPort;
  count: number;
}

function deferred<Value>(): Deferred<Value> {
  let resolve!: (value: Value) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function zoomReadbackError(): RionBridgeError {
  return surfaceError(
    "ELECTRON_GLOBAL_WEB_ZOOM_READBACK_FAILED",
    "The global Web surface did not acknowledge its requested zoom factor."
  );
}

function surfaceError(code: string, message: string): RionBridgeError {
  return new RionBridgeError({ code, message });
}

function fail(code: string, message: string): never {
  throw surfaceError(code, message);
}

function validateIdentifier(value: unknown, field: string): asserts value is string {
  if (
    typeof value !== "string" || value.length === 0 || value.length > 256 ||
    value !== value.trim() || value.includes("/") || value.includes("\\") ||
    [...value].some((character) => {
      const point = character.codePointAt(0)!;
      return point <= 0x1f || point === 0x7f;
    })
  ) {
    fail(
      "ELECTRON_GLOBAL_WEB_SURFACE_ID_INVALID",
      `Core supplied an invalid global Web ${field} identity.`
    );
  }
}

function validateGeneration(generation: unknown): asserts generation is number {
  if (!Number.isSafeInteger(generation) || (generation as number) < 1) {
    fail(
      "ELECTRON_GLOBAL_WEB_SURFACE_GENERATION_INVALID",
      "A positive native generation is required for the global Web surface."
    );
  }
}

function validateBounds(bounds: ChromiumRoleSurfaceBounds): void {
  if (
    !bounds ||
    ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger) ||
    bounds.width < 0 || bounds.height < 0
  ) {
    fail(
      "ELECTRON_GLOBAL_WEB_SURFACE_BOUNDS_INVALID",
      "Global Web surface bounds must contain finite integer coordinates and sizes."
    );
  }
}

function sameBounds(
  left: ChromiumRoleSurfaceBounds,
  right: ChromiumRoleSurfaceBounds
): boolean {
  return left.x === right.x && left.y === right.y &&
    left.width === right.width && left.height === right.height;
}

function validateZoomFactor(zoomFactor: number): void {
  if (!Number.isFinite(zoomFactor) || zoomFactor < 0.25 || zoomFactor > 5) {
    fail(
      "ELECTRON_GLOBAL_WEB_SURFACE_ZOOM_INVALID",
      "The global Web surface zoom factor must be between 0.25 and 5."
    );
  }
}

function canonicalWebUrl(value: unknown): string {
  if (typeof value === "string" && isWorkspaceStartUrl(value)) return value;
  if (
    typeof value !== "string" || value.length === 0 ||
    new TextEncoder().encode(value).byteLength > 2_048 ||
    value !== value.trim() ||
    [...value].some((character) => {
      const point = character.codePointAt(0)!;
      return character === "\\" || /\s/u.test(character) ||
        point <= 0x1f || point === 0x7f;
    })
  ) {
    fail(
      "ELECTRON_GLOBAL_WEB_SURFACE_URL_INVALID",
      "A canonical HTTP(S) URL is required for the global Web surface."
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    fail(
      "ELECTRON_GLOBAL_WEB_SURFACE_URL_INVALID",
      "A canonical HTTP(S) URL is required for the global Web surface."
    );
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.hostname.length === 0 || parsed.username.length > 0 ||
    parsed.password.length > 0
  ) {
    fail(
      "ELECTRON_GLOBAL_WEB_SURFACE_URL_INVALID",
      "A canonical HTTP(S) URL is required for the global Web surface."
    );
  }
  return parsed.href;
}

function isAllowedNavigation(value: string): boolean {
  try {
    canonicalWebUrl(value);
    return true;
  } catch {
    return false;
  }
}

type WorkspaceWindowOpenDecision =
  | Readonly<{ action: "navigate"; url: string }>
  | Readonly<{ action: "popup" }>
  | Readonly<{ action: "deny" }>;

function classifyWorkspaceWindowOpen(
  details: ChromiumWindowOpenDetails
): WorkspaceWindowOpenDecision {
  if (details.disposition === "new-window") return Object.freeze({ action: "popup" });
  if (!SAME_SURFACE_WINDOW_OPEN_DISPOSITIONS.has(details.disposition ?? "")) {
    return Object.freeze({ action: "deny" });
  }
  if (
    hasChromiumWindowOpenPostBody(details) ||
    (details.frameName !== undefined && details.frameName !== "" &&
      details.frameName !== "_blank")
  ) {
    return Object.freeze({ action: "deny" });
  }
  try {
    const url = canonicalWebUrl(details.url);
    return isWorkspaceStartUrl(url)
      ? Object.freeze({ action: "deny" })
      : Object.freeze({ action: "navigate", url });
  } catch {
    return Object.freeze({ action: "deny" });
  }
}

/**
 * Owns unprivileged Chromium surfaces for workspace Web slots. Managed roles
 * never enter this registry and global Web pages receive no preload bridge,
 * overlay channel, macro target, or background trusted-input capture.
 */
export class ChromiumGlobalWebSurfaceRegistry {
  readonly #retiredGenerations = new Map<string, number>();
  wasRetired(id: string, generation: number): boolean {
    return this.#retiredGenerations.get(id) === generation;
  }

  readonly #sessions: ChromiumGlobalWebSurfaceSessionOwnerPort;
  readonly #views: ChromiumWebContentsViewFactoryPort;
  readonly #nativeAttachments: ChromiumGlobalWebNativeAttachmentPort | null;
  readonly #popups: ChromiumPopupOwnerLifecyclePort | null;
  readonly #activeMainFrameFailures: ChromiumGlobalWebActiveMainFrameFailurePort | null;
  readonly #navigationCommits: ChromiumWorkspaceWebNavigationCommitPort | null;
  readonly #records = new Map<string, SurfaceRecord>();
  readonly #surfaceByView = new WeakMap<object, string>();
  readonly #surfaceByWebContents = new WeakMap<object, string>();
  readonly #surfaceByWebContentsId = new Map<number, string>();
  readonly #parentsById = new Map<number, ParentOwner>();
  #networkFailureSession: GlobalWebNetworkFailureSessionPort | null = null;
  #state: RegistryState = "open";
  #disposePromise: Promise<void> | null = null;

  constructor(
    sessions: ChromiumGlobalWebSurfaceSessionOwnerPort,
    views: ChromiumWebContentsViewFactoryPort,
    nativeAttachments: ChromiumGlobalWebNativeAttachmentPort | null = null,
    popups: ChromiumPopupOwnerLifecyclePort | null = null,
    activeMainFrameFailures: ChromiumGlobalWebActiveMainFrameFailurePort | null = null,
    navigationCommits: ChromiumWorkspaceWebNavigationCommitPort | null = null
  ) {
    this.#sessions = sessions;
    this.#views = views;
    this.#nativeAttachments = nativeAttachments;
    this.#popups = popups;
    this.#activeMainFrameFailures = activeMainFrameFailures;
    this.#navigationCommits = navigationCommits;
  }

  get activeCount(): number {
    return this.#records.size;
  }

  create(
    input: CreateChromiumGlobalWebSurfaceInput
  ): Promise<ChromiumGlobalWebSurfaceHandle> {
    this.#requireOpen();
    validateIdentifier(input.attemptGeneration, "attempt generation");
    validateIdentifier(input.surfaceId, "surface");
    validateIdentifier(input.slotId, "slot");
    validateIdentifier(input.tabId, "tab");
    validateIdentifier(input.windowId, "window");
    validateGeneration(input.generation);
    validateGeneration(input.windowGeneration);
    validateBounds(input.bounds);
    validateZoomFactor(input.zoomFactor);
    const url = canonicalWebUrl(input.url);
    this.#validateParent(input.parent);
    if (this.#records.size >= MAX_GLOBAL_WEB_SURFACES) {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_CAPACITY",
        "The bounded global Web surface registry is full."
      );
    }
    if (this.#records.has(input.surfaceId)) {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_OWNERSHIP_CONFLICT",
        "The synthetic Web identity already owns a native Chromium surface."
      );
    }
    const parentOwner = this.#parentsById.get(input.parent.id);
    if (parentOwner && parentOwner.parent !== input.parent) {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_PARENT_CONFLICT",
        "The parent ID is already bound to another native runtime window."
      );
    }

    const sessionLease = this.#sessions.acquireSurface(
      input.surfaceId,
      input.generation,
      input.profile
    );
    let view: ChromiumRoleWebContentsViewPort;
    try {
      this.#installNetworkFailureObservation(sessionLease.session);
      view = createTransparentRuntimeView(this.#views, {
        webPreferences: {
          ...buildUnprivilegedRemoteContentWebPreferences(),
          session: sessionLease.session
        }
      });
    } catch {
      return this.#rejectAfterSessionRelease(
        sessionLease,
        surfaceError(
          "ELECTRON_GLOBAL_WEB_SURFACE_CREATE_FAILED",
          "Electron could not create the global Web Chromium surface."
        )
      );
    }
    const contents = view.webContents;
    if (
      this.#surfaceByView.has(view) ||
      this.#surfaceByWebContents.has(contents) ||
      (Number.isSafeInteger(contents.id) && contents.id! > 0 &&
        this.#surfaceByWebContentsId.has(contents.id!))
    ) {
      return this.#rejectAfterUnattachedViewDestroy(
        contents,
        sessionLease,
        surfaceError(
          "ELECTRON_GLOBAL_WEB_SURFACE_NATIVE_ALIAS",
          "Electron returned one native Web surface for distinct identities."
        )
      );
    }
    if (contents.session !== sessionLease.session) {
      return this.#rejectAfterUnattachedViewDestroy(
        contents,
        sessionLease,
        surfaceError(
          "ELECTRON_GLOBAL_WEB_SURFACE_SESSION_MISMATCH",
          "The global Web surface is not bound to the exact shared session."
        )
      );
    }

    const record = this.#buildRecord(input, sessionLease, view, contents, url);
    if (record.destroyed) {
      return this.#rejectAfterSessionRelease(
        sessionLease,
        surfaceError(
          "ELECTRON_GLOBAL_WEB_SURFACE_CREATE_FAILED",
          "Electron returned an already-destroyed global Web surface."
        )
      );
    }
    try {
      this.#installSecurityPolicy(record);
      observeChromiumSurfaceAudibility(contents, input.onAudibleChange);
      view.setBounds({ ...input.bounds });
      if (!sameBounds(view.getBounds(), input.bounds)) {
        fail(
          "ELECTRON_GLOBAL_WEB_BOUNDS_READBACK_FAILED",
          "The global Web surface did not retain its initial bounds."
        );
      }
      view.setVisible(input.visible);
      contents.setAudioMuted(input.audioMuted);
      if (contents.isAudioMuted() !== input.audioMuted) {
        fail(
          "ELECTRON_GLOBAL_WEB_SURFACE_AUDIO_READBACK_FAILED",
          "The global Web surface did not retain its initial audio state."
        );
      }
    } catch {
      this.#removeAllListeners(record);
      return this.#rejectAfterUnattachedViewDestroy(
        contents,
        sessionLease,
        surfaceError(
          "ELECTRON_GLOBAL_WEB_SURFACE_CREATE_FAILED",
          "Electron could not secure the global Web Chromium surface."
        )
      );
    }
    if (input.parent.isDestroyed()) {
      this.#removeAllListeners(record);
      return this.#rejectAfterUnattachedViewDestroy(
        contents,
        sessionLease,
        surfaceError(
          "ELECTRON_GLOBAL_WEB_SURFACE_PARENT_INVALID",
          "A live native parent is required for the global Web surface."
        )
      );
    }

    this.#records.set(record.surfaceId, record);
    this.#surfaceByView.set(view, record.surfaceId);
    this.#surfaceByWebContents.set(contents, record.surfaceId);
    if (Number.isSafeInteger(contents.id) && contents.id! > 0) {
      this.#surfaceByWebContentsId.set(contents.id!, record.surfaceId);
    }
    this.#retainParent(record.parent);
    if (this.#nativeAttachments) {
      const settlement = this.#nativeAttachments.attachNonInputSurface({
        surfaceId: record.surfaceId,
        generation: record.generation,
        parent: record.parent,
        isCancelled: () => record.state !== "opening" || record.destroyed ||
          record.parent.isDestroyed(),
        attach: () => {
          record.parent.contentView.addChildView(record.view);
          record.attached = true;
        },
        detach: () => this.#detach(record)
      });
      record.nativeAttachmentSettlement = settlement;
      void settlement.then(
        () => {
          if (record.state !== "opening" || !record.attached || record.destroyed || record.parent.isDestroyed()) return;
          try { input.onAttached?.(); this.#loadAttachedRecord(record, url); }
          catch { this.#failInitialAttachment(record); }
        },
        () => this.#failInitialAttachment(record)
      );
    } else {
      try {
        record.parent.contentView.addChildView(record.view);
        record.attached = true;
        input.onAttached?.();
        this.#loadAttachedRecord(record, url);
      } catch {
        this.#failInitialAttachment(record);
      }
    }
    return record.creation.promise;
  }

  setBounds(
    surfaceId: string,
    generation: number,
    bounds: ChromiumRoleSurfaceBounds
  ): void {
    validateBounds(bounds);
    const view = this.#projectableRecord(surfaceId, generation).view;
    view.setBounds({ ...bounds });
    if (!sameBounds(view.getBounds(), bounds)) {
      fail(
        "ELECTRON_GLOBAL_WEB_BOUNDS_READBACK_FAILED",
        "The global Web surface did not acknowledge its requested bounds."
      );
    }
  }

  readProjection(
    surfaceId: string,
    generation: number
  ): Readonly<{
    bounds: ChromiumRoleSurfaceBounds;
    visible: boolean;
    zoomFactor: number;
  }> {
    const record = this.#projectableRecord(surfaceId, generation);
    const view = record.view;
    return Object.freeze({
      bounds: Object.freeze({ ...view.getBounds() }),
      visible: view.getVisible(),
      // Every Web surface shares one session, where Chromium keeps one zoom per
      // host: another slot or window on the same site can move the native value.
      zoomFactor: record.zoom.target
    });
  }

  setVisible(surfaceId: string, generation: number, visible: boolean): void {
    this.#projectableRecord(surfaceId, generation).view.setVisible(visible);
  }

  setZoomFactor(surfaceId: string, generation: number, zoomFactor: number): void {
    validateZoomFactor(zoomFactor);
    if (!this.#projectableRecord(surfaceId, generation).zoom.set(zoomFactor)) {
      throw zoomReadbackError();
    }
  }

  runtimeEvidence(
    surfaceId: string,
    generation: number
  ): ChromiumGlobalWebSurfaceRuntimeEvidence {
    const record = this.#projectableRecord(surfaceId, generation);
    const contents = this.#navigableContents(record);
    return Object.freeze({
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      contentProfilePath: record.sessionLease.chromiumUserDataDir,
      currentUrl: canonicalWebUrl(record.navigation.url ?? (contents.getURL() || record.initialUrl)),
      loading: record.navigation.loading,
      ...(record.navigation.errorCode === undefined ? {} : { errorCode: record.navigation.errorCode }),
      contentSession: record.sessionLease.session
    });
  }

  navigate(
    surfaceId: string,
    generation: number,
    url: string
  ): Promise<ChromiumGlobalWebSurfaceRuntimeEvidence> {
    const record = this.#projectableRecord(surfaceId, generation);
    const destination = canonicalWebUrl(url);
    return this.#observeNavigation(
      record,
      () => record.contents.loadURL(destination),
      destination
    );
  }

  goBack(
    surfaceId: string,
    generation: number
  ): Promise<ChromiumGlobalWebSurfaceRuntimeEvidence> {
    const record = this.#projectableRecord(surfaceId, generation);
    const contents = this.#navigableContents(record);
    if (!contents.navigationHistory.canGoBack()) {
      return Promise.resolve(this.runtimeEvidence(surfaceId, generation));
    }
    return this.#observeNavigation(record, () => contents.navigationHistory.goBack());
  }

  /** The exact live page, for its paired local shell. */
  pageContents(surfaceId: string, generation: number): ChromiumRoleSurfaceWebContentsPort {
    return this.#projectableRecord(surfaceId, generation).contents;
  }

  goForward(
    surfaceId: string,
    generation: number
  ): Promise<ChromiumGlobalWebSurfaceRuntimeEvidence> {
    const record = this.#projectableRecord(surfaceId, generation);
    const contents = this.#navigableContents(record);
    if (!contents.navigationHistory.canGoForward()) {
      return Promise.resolve(this.runtimeEvidence(surfaceId, generation));
    }
    return this.#observeNavigation(
      record,
      () => contents.navigationHistory.goForward()
    );
  }

  reload(
    surfaceId: string,
    generation: number
  ): Promise<ChromiumGlobalWebSurfaceRuntimeEvidence> {
    const record = this.#projectableRecord(surfaceId, generation);
    const contents = this.#navigableContents(record);
    return this.#observeNavigation(record, () => contents.reload());
  }

  async reparentSurface(
    surfaceId: string,
    generation: number,
    parent: ChromiumRoleSurfaceParentPort
  ): Promise<void> {
    const record = this.#projectableRecord(surfaceId, generation);
    this.#validateParent(parent);
    if (record.parent === parent) return;
    const targetOwner = this.#parentsById.get(parent.id);
    if (targetOwner && targetOwner.parent !== parent) {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_PARENT_CONFLICT",
        "The reparent target ID is already bound to another native window."
      );
    }
    const previous = record.parent;
    await this.#popups?.retireOwnerPopupsForMove({
      ownerKind: "globalWeb",
      ownerId: record.surfaceId,
      nativeGeneration: record.generation
    });
    const currentTargetOwner = this.#parentsById.get(parent.id);
    if (
      this.#projectableRecord(surfaceId, generation) !== record ||
      record.parent !== previous || parent.isDestroyed() ||
      (currentTargetOwner !== undefined && currentTargetOwner.parent !== parent)
    ) {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_REPARENT_FENCE_STALE",
        "The global Web surface or target host changed while its popups retired."
      );
    }
    if (this.#nativeAttachments) {
      // Settles, never rejects: a later move or close starts from what it left.
      const move = this.#moveNativeAttachment(
        this.#nativeAttachments, record, previous, parent
      );
      record.nativeAttachmentSettlement = move.catch(() => undefined);
      await move;
    } else {
      try {
        previous.contentView.removeChildView(record.view);
        record.attached = false;
      } catch {
        fail(
          "ELECTRON_GLOBAL_WEB_SURFACE_REPARENT_DETACH_FAILED",
          "The global Web surface could not detach from its prior native parent."
        );
      }
      record.parent = parent;
      try {
        parent.contentView.addChildView(record.view);
        record.attached = true;
      } catch {
        record.parent = previous;
        try {
          previous.contentView.addChildView(record.view);
          record.attached = true;
        } catch {
          record.state = "load-failed";
          fail(
            "ELECTRON_GLOBAL_WEB_SURFACE_REPARENT_ROLLBACK_FAILED",
            "The global Web surface could not attach to its target or restore its prior native parent."
          );
        }
        fail(
          "ELECTRON_GLOBAL_WEB_SURFACE_REPARENT_FAILED",
          "The global Web surface could not attach to its exact target native parent."
        );
      }
      this.#retainParent(parent);
      this.#releaseParent(previous);
    }
  }

  async #moveNativeAttachment(
    attachments: ChromiumGlobalWebNativeAttachmentPort,
    record: SurfaceRecord,
    previous: ChromiumRoleSurfaceParentPort,
    parent: ChromiumRoleSurfaceParentPort
  ): Promise<void> {
    // The first document can still be loading; it keeps its own terminal event.
    const retired = () => record.destroyed ||
      (record.state !== "active" && record.state !== "opening");
    const attachTo = (target: ChromiumRoleSurfaceParentPort) =>
      attachments.attachNonInputSurface({
        surfaceId: record.surfaceId,
        generation: record.generation,
        parent: target,
        isCancelled: () => retired() || target.isDestroyed(),
        attach: () => {
          target.contentView.addChildView(record.view);
          record.attached = true;
        },
        detach: () => this.#detach(record)
      });
    await record.nativeAttachmentSettlement;
    await attachments.detachNonInputSurface(
      record.surfaceId,
      record.generation,
      previous
    );
    record.parent = parent;
    try {
      await attachTo(parent);
    } catch {
      record.parent = previous;
      try {
        await attachTo(previous);
      } catch {
        if (!retired()) record.state = "load-failed";
        fail(
          "ELECTRON_GLOBAL_WEB_SURFACE_REPARENT_ROLLBACK_FAILED",
          "The global Web surface could not attach to its target or restore its prior AppKit host."
        );
      }
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_REPARENT_FAILED",
        "The global Web surface could not attach to its exact target AppKit host."
      );
    }
    this.#retainParent(parent);
    this.#releaseParent(previous);
  }

  audioMuted(surfaceId: string, generation: number): boolean {
    return this.#projectableRecord(surfaceId, generation).contents.isAudioMuted();
  }

  isCurrentlyAudible(surfaceId: string, generation: number): boolean {
    validateIdentifier(surfaceId, "surface");
    validateGeneration(generation);
    const record = this.#records.get(surfaceId);
    if (!record) {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_NOT_FOUND",
        "The synthetic Web identity has no native Chromium surface."
      );
    }
    if (record.generation !== generation) {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_STALE_GENERATION",
        "The global Web surface generation is stale."
      );
    }
    if (record.state === "closing" || record.destroyed ||
      record.contents.isDestroyed()) {
      return false;
    }
    if (record.state !== "active") {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_NOT_ACTIVE",
        "The global Web Chromium surface is not active."
      );
    }
    return record.contents.isCurrentlyAudible();
  }

  setAudioMuted(surfaceId: string, generation: number, muted: boolean): void {
    const contents = this.#projectableRecord(surfaceId, generation).contents;
    contents.setAudioMuted(muted);
    if (contents.isAudioMuted() !== muted) {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_AUDIO_READBACK_FAILED",
        "The global Web surface did not acknowledge its requested audio state."
      );
    }
  }

  closeSurface(surfaceId: string, generation: number): Promise<boolean> {
    validateIdentifier(surfaceId, "surface");
    validateGeneration(generation);
    const record = this.#records.get(surfaceId);
    if (!record) return Promise.resolve(false);
    if (record.generation !== generation) {
      return Promise.reject(surfaceError(
        "ELECTRON_GLOBAL_WEB_SURFACE_STALE_GENERATION",
        "The global Web surface generation is stale."
      ));
    }
    record.navigation.cancel("DESTROYED");
    record.state = "closing";
    return (this.#navigationCommits?.drain() ?? Promise.resolve())
      .then(() => this.#beginTerminalClose(record));
  }

  dispose(): Promise<void> {
    if (this.#disposePromise) return this.#disposePromise;
    if (this.#state === "disposed") return Promise.resolve();
    this.#state = "draining";
    this.#disposePromise = Promise.allSettled(
      [...this.#records.values()].map((record) =>
        this.closeSurface(record.surfaceId, record.generation)
      )
    ).then(async (results) => {
      const failure = results.find(
        (result): result is PromiseRejectedResult => result.status === "rejected"
      );
      if (failure) throw failure.reason;
      await this.#sessions.dispose();
      this.#removeNetworkFailureObservation();
      this.#state = "disposed";
    }).catch((error: unknown) => {
      this.#disposePromise = null;
      throw error;
    });
    return this.#disposePromise;
  }

  #buildRecord(
    input: CreateChromiumGlobalWebSurfaceInput,
    sessionLease: ChromiumGlobalWebSurfaceLease,
    view: ChromiumRoleWebContentsViewPort,
    contents: ChromiumRoleSurfaceWebContentsPort,
    initialUrl: string
  ): SurfaceRecord {
    const record: SurfaceRecord = {
      attemptGeneration: input.attemptGeneration,
      surfaceId: input.surfaceId,
      slotId: input.slotId,
      generation: input.generation,
      tabId: input.tabId,
      windowGeneration: input.windowGeneration,
      windowId: input.windowId,
      initialUrl,
      navigation: new ChromiumWorkspaceWebNavigation(contents, () => {
        if (record.state !== "active" || record.destroyed || !input.onNavigationChange) return;
        let evidence: ChromiumGlobalWebSurfaceRuntimeEvidence;
        try {
          evidence = this.runtimeEvidence(record.surfaceId, record.generation);
        } catch {
          // A same-document URL (pushState or fragment) bypasses will-navigate
          // and can exceed the canonical URL bound. Skip that observation like
          // #commitNavigation does instead of throwing from a native listener.
          return;
        }
        input.onNavigationChange(evidence);
      },(code, url, source, networkError) => this.#reportActiveMainFrameFailure(record, code, url, source, networkError)),
      sessionLease,
      view,
      contents,
      creation: deferred(),
      webContentsDestroyed: deferred(),
      destruction: deferred(),
      parent: input.parent,
      listeners: undefined as unknown as SurfaceListeners,
      state: "opening",
      attached: false,
      destroyed: contents.isDestroyed(),
      loadSettled: false,
      zoom: new ChromiumPageZoom(contents, input.zoomFactor),
      initialDocument: "none",
      nativeAttachmentSettlement: null,
      nativeRetirement: null,
      closePromise: null,
      releasePromise: null,
      terminalObservation: null,
      terminalFailure: null,
      nativeAttachmentRetired: false,
      activeFailureReported: false,
      windowOpenNavigationLane: Promise.resolve()
    };
    record.listeners = {
      beforeInputEvent: (_event, input) => preserveChromiumFunctionKeyInput(contents, input),
      didCreateWindow: (popupWindow, details) => {
        const openerFrame = record.contents.mainFrame;
        if (
          !this.#popups || !openerFrame || this.#state !== "open" ||
          record.state !== "active" || record.destroyed ||
          this.#records.get(record.surfaceId) !== record
        ) {
          if (!popupWindow.isDestroyed()) popupWindow.destroy();
          return;
        }
        this.#popups.didCreateWindow(Object.freeze({
          ownerKind: "globalWeb",
          ownerId: record.surfaceId,
          slotId: record.slotId,
          nativeGeneration: record.generation,
          parent: record.parent,
          session: record.sessionLease.session,
          openerFrame
        }), popupWindow, details);
      },
      didStartNavigation: (details) => {
        if (details.isMainFrame) {
          record.activeFailureReported = false;
          record.navigation.started(details.url);
        }
      },
      didRedirectNavigation: (_event, url, _inPlace, isMainFrame) => {
        if (isMainFrame) record.navigation.redirected(url);
      },
      didFinishLoad: () => {
        this.#finishInitialLoad(record, input);
        record.navigation.finished();
      },
      didNavigate: (_event, url) => {
        record.initialDocument = "committed";
        this.#projectCommittedZoom(record);
        if (record.navigation.committed(url)) this.#commitNavigation(record, input, url);
      },
      didNavigateInPage: (_event, url, isMainFrame) => {
        if (isMainFrame && record.navigation.committed(url)) {
          record.navigation.finished();
          this.#commitNavigation(record, input, url);
        }
      },
      didFailLoad: (_event, code, _description, url, isMainFrame) => {
        if (!isMainFrame) return;
        if (record.state === "opening") {
          // A cancelled load ends at did-finish-load or did-stop-loading.
          if (code !== -3) this.#failInitialLoad(record);
          else if (record.initialDocument === "committed") record.initialDocument = "stopped";
        } else if (record.state === "active") record.navigation.fail(code, url, "did-fail-load");
      },
      // EventBound: Chromium stops loading after every finish or failure, so a
      // main-frame load still open here never reached a document, unless its
      // committed page ended its own load (window.stop()) and keeps running.
      didStopLoading: () => {
        if (record.state === "opening" && record.initialDocument === "stopped") {
          record.listeners.didFinishLoad();
        }
        if (record.state === "opening") this.#failInitialLoad(record);
        else if (record.state === "active") record.navigation.stopped();
      },
      didFailProvisionalLoad: (_event, code, _description, url, isMainFrame) => {
        if (isMainFrame && record.state === "active") {
          record.navigation.fail(code, url, "did-fail-provisional-load");
        }
      },
      renderProcessGone: () => {
        if (record.state === "opening") this.#failInitialLoad(record);
        else if (record.state === "active") {
          record.navigation.fail(0, record.navigation.url ?? contents.getURL(), "render-process-gone");
        }
      },
      enteredHtmlFullscreen: () => input.onContainedFullscreenChange?.(true),
      leftHtmlFullscreen: () => input.onContainedFullscreenChange?.(false),
      destroyed: () => this.#onDestroyed(record),
      willAttachWebview: (event) => event.preventDefault(),
      willNavigate: (event, destination) => {
        if (!isAllowedNavigation(destination)) event.preventDefault();
      },
      willRedirect: (event, destination) => {
        if (!isAllowedNavigation(destination)) event.preventDefault();
      }
    };
    return record;
  }

  #installSecurityPolicy(record: SurfaceRecord): void {
    const contents = record.contents;
    contents.setWindowOpenHandler((details) => {
      const decision = classifyWorkspaceWindowOpen(details);
      if (decision.action === "navigate") {
        this.#enqueueWindowOpenNavigation(record, details, decision.url);
      } else if (
        decision.action === "popup" &&
        this.#popups && this.#state === "open" && record.state === "active" &&
        !record.destroyed && this.#records.get(record.surfaceId) === record
      ) {
        const openerFrame = contents.mainFrame;
        if (!openerFrame) return { action: "deny" };
        return this.#popups.handleWindowOpen(Object.freeze({
          ownerKind: "globalWeb",
          ownerId: record.surfaceId,
          slotId: record.slotId,
          nativeGeneration: record.generation,
          parent: record.parent,
          session: record.sessionLease.session,
          openerFrame
        }), details);
      }
      return { action: "deny" };
    });
    contents.on("before-input-event", record.listeners.beforeInputEvent);
    contents.on("did-create-window", record.listeners.didCreateWindow);
    contents.on("will-attach-webview", record.listeners.willAttachWebview);
    observeWorkspaceStartPage(contents);
    contents.on("will-navigate", record.listeners.willNavigate);
    contents.on("will-redirect", record.listeners.willRedirect);
    contents.on("did-start-navigation", record.listeners.didStartNavigation);
    contents.on("did-redirect-navigation", record.listeners.didRedirectNavigation);
    contents.on("did-fail-provisional-load", record.listeners.didFailProvisionalLoad);
    contents.on("render-process-gone", record.listeners.renderProcessGone);
    contents.on("did-finish-load", record.listeners.didFinishLoad);
    contents.on("did-navigate", record.listeners.didNavigate);
    contents.on("did-navigate-in-page", record.listeners.didNavigateInPage);
    contents.on("did-fail-load", record.listeners.didFailLoad);
    contents.on("did-stop-loading", record.listeners.didStopLoading);
    contents.on("enter-html-full-screen", record.listeners.enteredHtmlFullscreen);
    contents.on("leave-html-full-screen", record.listeners.leftHtmlFullscreen);
    contents.on("destroyed", record.listeners.destroyed);
  }

  #enqueueWindowOpenNavigation(
    record: SurfaceRecord,
    details: ChromiumWindowOpenDetails,
    destination: string
  ): void {
    const httpReferrer = details.referrer?.url
      ? Object.freeze({ ...details.referrer })
      : undefined;
    record.windowOpenNavigationLane = record.windowOpenNavigationLane.then(async () => {
      if (
        this.#state !== "open" || record.state !== "active" || record.destroyed ||
        this.#records.get(record.surfaceId) !== record
      ) return;
      try {
        await this.#observeNavigation(
          record,
          () => record.contents.loadURL(
            destination,
            httpReferrer ? { httpReferrer } : undefined
          ),
          destination
        );
      } catch {
        // EventBound: the exact did-fail-load, loadURL rejection, destruction,
        // or superseding surface lifecycle already owns the terminal outcome.
      }
    });
  }

  #projectCommittedZoom(record: SurfaceRecord): void {
    if (record.destroyed || this.#records.get(record.surfaceId) !== record ||
        (record.state !== "opening" && record.state !== "active")) return;
    if (record.zoom.documentCommitted() || record.state === "active") return;
    this.#failInitialLoad(record, zoomReadbackError());
    this.#observeTerminalClose(record);
  }

  #finishInitialLoad(
    record: SurfaceRecord,
    input: CreateChromiumGlobalWebSurfaceInput
  ): void {
    this.#projectCommittedZoom(record);
    if (record.state !== "opening" || record.loadSettled) return;
    let loadedUrl: string;
    try {
      loadedUrl = canonicalWebUrl(record.contents.getURL());
    } catch {
      return;
    }
    record.state = "active";
    record.loadSettled = true;
    record.creation.resolve(Object.freeze({
      surfaceId: record.surfaceId,
      slotId: record.slotId,
      generation: record.generation,
      parentId: record.parent.id,
      url: loadedUrl
    }));
    if (loadedUrl !== record.initialUrl) {
      this.#commitNavigation(record, input, loadedUrl);
    }
  }

  #commitNavigation(
    record: SurfaceRecord,
    input: CreateChromiumGlobalWebSurfaceInput,
    url: string
  ): void {
    if (
      record.state !== "active" || record.activeFailureReported ||
      this.#records.get(record.surfaceId) !== record
    ) return;
    let canonicalUrl: string;
    try {
      canonicalUrl = canonicalWebUrl(url);
    } catch {
      return;
    }
    input.onNavigationChange?.(
      this.runtimeEvidence(record.surfaceId, record.generation)
    );
    const commit = Object.freeze({
      attemptGeneration: record.attemptGeneration,
      surfaceGeneration: record.generation,
      surfaceId: record.surfaceId,
      slotId: record.slotId,
      tabId: record.tabId,
      url: canonicalUrl,
      windowGeneration: record.windowGeneration,
      windowId: record.windowId
    });
    input.onNavigationCommitted?.(commit);
    this.#navigationCommits?.report(commit);
  }

  #failInitialLoad(record: SurfaceRecord, error?: unknown): void {
    if (record.state !== "opening" || record.loadSettled) return;
    record.state = "load-failed";
    record.loadSettled = true;
    record.creation.reject(error ?? surfaceError(
      "ELECTRON_GLOBAL_WEB_SURFACE_LOAD_FAILED",
      "The global Web surface did not finish its main-frame load."
    ));
  }

  #failInitialAttachment(record: SurfaceRecord): void {
    if (record.state !== "opening" || record.loadSettled) return;
    record.state = "load-failed";
    record.loadSettled = true;
    this.#removeLoadListeners(record);
    record.creation.reject(surfaceError(
      "ELECTRON_GLOBAL_WEB_SURFACE_NATIVE_ATTACH_FAILED",
      "The global Web surface did not establish exact native ownership."
    ));
    this.#observeTerminalClose(record);
  }

  #loadAttachedRecord(record: SurfaceRecord, url: string): void {
    if (record.state !== "opening" || record.destroyed || !record.attached) {
      this.#failInitialAttachment(record);
      return;
    }
    try {
      const load = record.contents.loadURL(url);
      // EventBound: did-finish-load/did-fail-load terminalizes navigation.
      void load.catch(() => undefined);
    } catch {
      this.#failInitialLoad(record);
    }
  }

  #beginTerminalClose(record: SurfaceRecord): Promise<boolean> {
    if (record.closePromise) return record.closePromise;
    record.navigation.cancel("DESTROYED");
    record.state = "closing";
    record.terminalFailure = null;
    const completion = deferred<boolean>();
    record.closePromise = completion.promise;
    const continueAfterNativeRetirement = (): Promise<boolean> => {
      record.nativeAttachmentRetired = true;
      if (this.#nativeAttachments) {
        if (record.attached) {
          fail(
            "ELECTRON_GLOBAL_WEB_SURFACE_NATIVE_RETIREMENT_INCOMPLETE",
            "AppKit acknowledged retirement without detaching the exact global Web surface."
          );
        }
      } else {
        this.#detach(record);
      }
      if (!record.destroyed) {
        record.view.setVisible(false);
        record.contents.close({ waitForBeforeUnload: false });
      }
      // EventBound: Chromium destruction becomes terminal only after AppKit's
      // FIFO has acknowledged non-input retirement and physical detach.
      return record.webContentsDestroyed.promise.then(() => {
        record.destruction.resolve();
        return this.#releaseDestroyedRecord(record);
      });
    };
    const continueAfterPopupRetirement = () => this.#nativeAttachments
      ? this.#retireNativeAttachment(record).then(continueAfterNativeRetirement)
      : continueAfterNativeRetirement();
    const terminal = this.#popups
      ? this.#popups.retireOwner({
          ownerKind: "globalWeb",
          ownerId: record.surfaceId,
          nativeGeneration: record.generation
        }).then(continueAfterPopupRetirement)
      : continueAfterPopupRetirement();
    void terminal.then(completion.resolve, (error: unknown) => {
      if (record.closePromise === completion.promise) {
        record.state = "quarantined";
        record.terminalFailure = error;
        record.closePromise = null;
      }
      completion.reject(error);
    });
    return completion.promise;
  }

  #observeTerminalClose(record: SurfaceRecord): void {
    const terminal = this.#beginTerminalClose(record);
    record.terminalObservation = terminal.then(
      () => undefined,
      (error: unknown) => {
        record.terminalFailure = error;
      }
    );
  }

  #onDestroyed(record: SurfaceRecord): void {
    if (record.destroyed) return;
    record.destroyed = true;
    record.navigation.cancel("DESTROYED");
    record.state = "closing";
    if (!record.loadSettled) {
      record.loadSettled = true;
      this.#removeLoadListeners(record);
      record.creation.reject(surfaceError(
        "ELECTRON_GLOBAL_WEB_SURFACE_DESTROYED",
        "The global Web surface was destroyed before load completion."
      ));
    }
    record.webContentsDestroyed.resolve();
    this.#observeTerminalClose(record);
  }

  #retireNativeAttachment(record: SurfaceRecord): Promise<void> {
    if (!this.#nativeAttachments) return Promise.resolve();
    if (record.nativeRetirement) return record.nativeRetirement;
    // A rejected or cancelled mount left no native ownership to retire.
    const retire = () => record.attached
      ? this.#nativeAttachments!.detachNonInputSurface(
          record.surfaceId, record.generation, record.parent
        )
      : Promise.resolve();
    // Both attachment outcomes require the exact native retirement receipt.
    // A rejected mount must not prevent destruction and block the next attempt.
    const requestedRetirement = (record.nativeAttachmentSettlement ??
      Promise.resolve()).then(retire, retire);
    const retirement = requestedRetirement.catch((error: unknown) => {
      if (record.nativeRetirement === retirement) {
        record.nativeRetirement = null;
      }
      throw error;
    });
    record.nativeRetirement = retirement;
    return retirement;
  }

  #releaseDestroyedRecord(record: SurfaceRecord): Promise<boolean> {
    if (record.releasePromise) return record.releasePromise;
    if (
      !record.destroyed ||
      !record.nativeAttachmentRetired ||
      record.attached
    ) {
      return Promise.reject(surfaceError(
        "ELECTRON_GLOBAL_WEB_SURFACE_RELEASE_BEFORE_NATIVE_RETIREMENT",
        "The global Web surface must be destroyed and exactly detached before shared-session release."
      ));
    }
    record.releasePromise = this.#sessions.releaseSurface(record.sessionLease)
      .then(() => {
        this.#removeAllListeners(record);
        if (this.#records.get(record.surfaceId) === record) {
          this.#records.delete(record.surfaceId);
        this.#retiredGenerations.set(record.surfaceId, record.generation);
        }
        if (record.contents.id !== undefined &&
          this.#surfaceByWebContentsId.get(record.contents.id) === record.surfaceId) {
          this.#surfaceByWebContentsId.delete(record.contents.id);
        }
        this.#releaseParent(record.parent);
        return true;
      })
      .catch((error: unknown) => {
        record.releasePromise = null;
        throw error;
      });
    return record.releasePromise;
  }

  #rejectAfterSessionRelease(
    lease: ChromiumGlobalWebSurfaceLease,
    primary: RionBridgeError
  ): Promise<never> {
    return this.#sessions.releaseSurface(lease).then(
      () => Promise.reject(primary),
      () => Promise.reject(surfaceError(
        "ELECTRON_GLOBAL_WEB_SURFACE_SESSION_RELEASE_FAILED",
        "The failed global Web surface retained unknown shared-session ownership."
      ))
    );
  }

  #rejectAfterUnattachedViewDestroy(
    contents: ChromiumRoleSurfaceWebContentsPort,
    lease: ChromiumGlobalWebSurfaceLease,
    primary: RionBridgeError
  ): Promise<never> {
    if (contents.isDestroyed()) {
      return this.#rejectAfterSessionRelease(lease, primary);
    }
    const destroyed = deferred<void>();
    const onDestroyed = () => {
      contents.removeListener("destroyed", onDestroyed);
      destroyed.resolve();
    };
    contents.on("destroyed", onDestroyed);
    try {
      contents.close({ waitForBeforeUnload: false });
    } catch {
      // EventBound: ownership remains until Electron emits destroyed.
    }
    return destroyed.promise.then(() =>
      this.#rejectAfterSessionRelease(lease, primary)
    );
  }

  #projectableRecord(surfaceId: string, generation: number): SurfaceRecord {
    return this.#activeRecord(surfaceId, generation, true);
  }

  #activeRecord(surfaceId: string, generation: number, presentation = false): SurfaceRecord {
    validateIdentifier(surfaceId, "surface");
    validateGeneration(generation);
    const record = this.#records.get(surfaceId);
    if (!record) {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_NOT_FOUND",
        "The synthetic Web identity has no native Chromium surface."
      );
    }
    if (record.generation !== generation) {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_STALE_GENERATION",
        "The global Web surface generation is stale."
      );
    }
    if ((record.state !== "active" && !(presentation && record.state === "opening" && record.attached)) || record.destroyed) {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_NOT_ACTIVE",
        "The global Web Chromium surface is not active."
      );
    }
    return record;
  }

  #navigableContents(record: SurfaceRecord): NavigableGlobalWebContents {
    const contents = record.contents as NavigableGlobalWebContents;
    if (
      !contents.navigationHistory ||
      typeof contents.navigationHistory.canGoBack !== "function" ||
      typeof contents.navigationHistory.canGoForward !== "function" ||
      typeof contents.navigationHistory.goBack !== "function" ||
      typeof contents.navigationHistory.goForward !== "function" ||
      typeof contents.reload !== "function"
    ) {
      fail(
        "ELECTRON_GLOBAL_WEB_NAVIGATION_UNAVAILABLE",
        "The Chromium Web surface does not expose its exact navigation-history owner."
      );
    }
    return contents;
  }

  #observeNavigation(
    record: SurfaceRecord,
    begin: () => void | Promise<void>,
    requestedUrl?: string
  ): Promise<ChromiumGlobalWebSurfaceRuntimeEvidence> {
    record.activeFailureReported = false;
    return record.navigation.run(begin, requestedUrl).then(() =>
      this.runtimeEvidence(record.surfaceId, record.generation)
    );
  }

  #reportActiveMainFrameFailure(
    record: SurfaceRecord,
    errorCode: number,
    validatedUrl: string,
    source: WorkspaceWebFailureSource,
    networkError?: string
  ): void {
    if (
      record.state !== "active" || record.destroyed ||
      this.#records.get(record.surfaceId) !== record ||
      record.activeFailureReported
    ) {
      return;
    }
    record.activeFailureReported = true;
    this.#activeMainFrameFailures?.report(Object.freeze({
      attemptGeneration: record.attemptGeneration,
      errorCode,
      source,
      ...(networkError === undefined ? {} : { networkError }),
      surfaceGeneration: record.generation,
      surfaceId: record.surfaceId,
      tabId: record.tabId,
      validatedUrl,
      windowGeneration: record.windowGeneration,
      windowId: record.windowId
    }));
  }

  #installNetworkFailureObservation(session: object): void {
    const candidate = session as Partial<GlobalWebNetworkFailureSessionPort>;
    if (!candidate.webRequest ||
      typeof candidate.webRequest.onErrorOccurred !== "function") {
      fail(
        "ELECTRON_GLOBAL_WEB_NETWORK_OBSERVER_UNAVAILABLE",
        "The global Web Session cannot publish authoritative request failures."
      );
    }
    if (this.#networkFailureSession === candidate) return;
    if (this.#networkFailureSession) {
      fail(
        "ELECTRON_GLOBAL_WEB_NETWORK_OBSERVER_CONFLICT",
        "The global Web registry received more than one shared Session owner."
      );
    }
    candidate.webRequest.onErrorOccurred((details) => {
      if (details.resourceType !== "mainFrame") return;
      const surfaceId = details.webContents
        ? this.#surfaceByWebContents.get(details.webContents)
        : Number.isSafeInteger(details.webContentsId)
          ? this.#surfaceByWebContentsId.get(details.webContentsId!)
          : undefined;
      const record = surfaceId ? this.#records.get(surfaceId) : undefined;
      // The main-frame observer owns terminality. This fallback is admitted only
      // for its current URL; aborted requests are cancellations, never failures.
      if (record && record.state === "active") {
        record.navigation.fail(details.error === "net::ERR_ABORTED" ? -3 : 0,
          details.url, "network", /^net::ERR_[A-Z_]{1,80}$/u.test(details.error) ? details.error : undefined);
      }
    });
    this.#networkFailureSession = candidate as GlobalWebNetworkFailureSessionPort;
  }

  #removeNetworkFailureObservation(): void {
    if (!this.#networkFailureSession) return;
    this.#networkFailureSession.webRequest.onErrorOccurred(null);
    this.#networkFailureSession = null;
  }

  #validateParent(parent: ChromiumRoleSurfaceParentPort): void {
    if (
      !Number.isSafeInteger(parent.id) || parent.id < 1 || parent.isDestroyed()
    ) {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_PARENT_INVALID",
        "A live native parent is required for the global Web surface."
      );
    }
  }

  #requireOpen(): void {
    if (this.#state !== "open") {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_REGISTRY_DRAINING",
        "The global Web surface registry is draining and rejects new work."
      );
    }
  }

  #retainParent(parent: ChromiumRoleSurfaceParentPort): void {
    const existing = this.#parentsById.get(parent.id);
    if (existing) {
      existing.count += 1;
      return;
    }
    this.#parentsById.set(parent.id, { parent, count: 1 });
  }

  #releaseParent(parent: ChromiumRoleSurfaceParentPort): void {
    const existing = this.#parentsById.get(parent.id);
    if (!existing || existing.parent !== parent) return;
    existing.count -= 1;
    if (existing.count === 0) this.#parentsById.delete(parent.id);
  }

  #detach(record: SurfaceRecord): void {
    if (!record.attached) return;
    // A destroyed parent has already released every child view natively.
    if (record.parent.isDestroyed()) {
      record.attached = false;
      return;
    }
    try {
      record.parent.contentView.removeChildView(record.view);
    } catch {
      fail(
        "ELECTRON_GLOBAL_WEB_SURFACE_NATIVE_DETACH_FAILED",
        "The global Web surface could not detach from its exact native parent."
      );
    }
    record.attached = false;
  }

  #removeLoadListeners(record: SurfaceRecord): void {
    record.contents.removeListener(
      "did-finish-load",
      record.listeners.didFinishLoad
    );
    record.contents.removeListener(
      "did-fail-load",
      record.listeners.didFailLoad
    );
    record.contents.removeListener("did-stop-loading", record.listeners.didStopLoading);
    record.contents.removeListener("did-navigate", record.listeners.didNavigate);
    record.contents.removeListener(
      "did-navigate-in-page",
      record.listeners.didNavigateInPage
    );
  }

  #removeAllListeners(record: SurfaceRecord): void {
    record.navigation.cancel("DESTROYED");
    record.contents.removeListener("did-redirect-navigation", record.listeners.didRedirectNavigation);
    record.contents.removeListener("did-fail-provisional-load", record.listeners.didFailProvisionalLoad);
    record.contents.removeListener("render-process-gone", record.listeners.renderProcessGone);
    this.#removeLoadListeners(record);
    record.contents.removeListener("before-input-event", record.listeners.beforeInputEvent);
    record.contents.removeListener(
      "did-create-window",
      record.listeners.didCreateWindow
    );
    record.contents.removeListener(
      "will-attach-webview",
      record.listeners.willAttachWebview
    );
    record.contents.removeListener(
      "will-navigate",
      record.listeners.willNavigate
    );
    record.contents.removeListener(
      "will-redirect",
      record.listeners.willRedirect
    );
    record.contents.removeListener(
      "did-start-navigation",
      record.listeners.didStartNavigation
    );
    record.contents.removeListener(
      "enter-html-full-screen",
      record.listeners.enteredHtmlFullscreen
    );
    record.contents.removeListener(
      "leave-html-full-screen",
      record.listeners.leftHtmlFullscreen
    );
    record.contents.removeListener("destroyed", record.listeners.destroyed);
  }
}
