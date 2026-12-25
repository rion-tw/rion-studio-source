import type {
  KeyboardInputEvent,
  MouseInputEvent,
  UploadFile,
  UploadRawData
} from "electron";
import type { RolePathsRecord } from "../../shared/generated";
import type {
  ChromiumRoleExtensionSurfacePort,
  ChromiumRoleSessionHandle,
  ChromiumRoleSessionPort
} from "./chromiumRoleSessionRegistry";
import type { SandboxedRemoteContentWebPreferences } from "./security";
import type {
  ChromiumPopupWindowPort,
  ChromiumWindowOpenDetails,
  ChromiumWindowOpenHandlerResponse
} from "./chromiumPopupPorts";
import type { ChromiumCdpDebuggerPort } from "./chromiumCdpInputSession";

export interface ChromiumRoleSurfaceBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ChromiumRoleSurfaceEvent {
  preventDefault: () => void;
}

export interface ChromiumRoleSurfaceInputEvent {
  readonly alt: boolean;
  readonly code: string;
  readonly control: boolean;
  readonly isAutoRepeat: boolean;
  readonly key: string;
  readonly meta: boolean;
  readonly shift: boolean;
  readonly type: "keyDown" | "keyUp" | string;
}

export interface ChromiumRoleSurfaceEventMap {
  readonly focus: () => void;
  readonly blur: () => void;
  readonly "before-input-event": (
    event: ChromiumRoleSurfaceEvent,
    input: ChromiumRoleSurfaceInputEvent
  ) => void;
  readonly "did-start-navigation": (
    details: Readonly<{
      isMainFrame: boolean;
      isSameDocument: boolean;
      url?: string;
    }>
  ) => void;
  readonly "did-redirect-navigation": ChromiumRoleSurfaceEventMap["will-redirect"];
  readonly "did-finish-load": () => void;
  readonly "did-stop-loading": () => void;
  readonly "did-create-window": (
    window: ChromiumPopupWindowPort,
    details: ChromiumWindowOpenDetails
  ) => void;
  readonly "did-navigate": (
    event: unknown,
    url: string,
    httpResponseCode: number,
    httpStatusText: string
  ) => void;
  readonly "did-navigate-in-page": (
    event: unknown,
    url: string,
    isMainFrame: boolean,
    frameProcessId: number,
    frameRoutingId: number
  ) => void;
  readonly "did-fail-provisional-load": ChromiumRoleSurfaceEventMap["did-fail-load"];
  readonly "did-fail-load": (
    event: unknown,
    errorCode: number,
    errorDescription: string,
    validatedUrl: string,
    isMainFrame: boolean,
    frameProcessId: number,
    frameRoutingId: number
  ) => void;
  readonly "audio-state-changed": (event: Readonly<{ audible: boolean }>) => void;
  readonly "enter-html-full-screen": () => void;
  readonly "leave-html-full-screen": () => void;
  readonly "content-bounds-updated": (
    event: ChromiumRoleSurfaceEvent,
    bounds: ChromiumRoleSurfaceBounds
  ) => void;
  readonly "page-title-updated": (
    event: ChromiumRoleSurfaceEvent,
    title: string,
    explicitSet: boolean
  ) => void;
  readonly "render-process-gone": (event: unknown, details: unknown) => void;
  readonly unresponsive: () => void;
  readonly "found-in-page": (
    event: unknown,
    result: Readonly<{ activeMatchOrdinal: number; matches: number; requestId: number }>
  ) => void;
  readonly responsive: () => void;
  readonly destroyed: () => void;
  readonly "will-attach-webview": (event: ChromiumRoleSurfaceEvent) => void;
  readonly "will-navigate": (
    event: ChromiumRoleSurfaceEvent,
    url: string
  ) => void;
  readonly "will-redirect": (
    event: ChromiumRoleSurfaceEvent,
    url: string,
    isInPlace: boolean,
    isMainFrame: boolean,
    frameProcessId: number,
    frameRoutingId: number
  ) => void;
}

export interface ChromiumRoleSurfaceWebContentsPort {
  readonly debugger?: ChromiumCdpDebuggerPort;
  focus?: () => void;
  findInPage?: (text: string, options: { findNext: boolean; forward: boolean }) => number;
  stopFindInPage?: (action: "keepSelection") => void;
  isFocused?: () => boolean;
  sendInputEvent?: (event: KeyboardInputEvent | MouseInputEvent) => void;
  readonly id?: number;
  readonly mainFrame?: Readonly<{
    readonly frameToken: string;
    readonly framesInSubtree?: readonly Readonly<{ osProcessId: number }>[];
    readonly processId?: number;
    readonly routingId?: number;
  }>;
  readonly opener?: Readonly<{
    readonly frameToken?: string;
    readonly processId?: number;
    readonly routingId?: number;
  }> | null;
  readonly session: ChromiumRoleSessionPort;
  capturePage?: () => Promise<Readonly<{ isEmpty: () => boolean; toPNG: () => Buffer }>>;
  close: (options?: { readonly waitForBeforeUnload?: boolean }) => void;
  executeJavaScriptInIsolatedWorld: (
    worldId: number,
    scripts: Array<Readonly<{ code: string; url?: string }>>,
    userGesture?: boolean
  ) => Promise<unknown>;
  getURL: () => string;
  getZoomFactor: () => number;
  isCrashed?: () => boolean;
  isAudioMuted: () => boolean;
  isCurrentlyAudible: () => boolean;
  isDestroyed: () => boolean;
  loadURL: (url: string, options?: Readonly<{
    extraHeaders?: string;
    httpReferrer?: Readonly<{ url: string; policy: string }>;
    postData?: Array<UploadRawData | UploadFile>;
  }>) => Promise<void>;
  reload: () => void;
  on: <EventName extends keyof ChromiumRoleSurfaceEventMap>(
    event: EventName,
    listener: ChromiumRoleSurfaceEventMap[EventName]
  ) => unknown;
  removeListener: <EventName extends keyof ChromiumRoleSurfaceEventMap>(
    event: EventName,
    listener: ChromiumRoleSurfaceEventMap[EventName]
  ) => unknown;
  send: (channel: string, ...arguments_: unknown[]) => void;
  setWindowOpenHandler(
    handler: (details: ChromiumWindowOpenDetails) => ChromiumWindowOpenHandlerResponse
  ): void;
  setAudioMuted: (muted: boolean) => void;
  setZoomFactor: (factor: number) => void;
  setIgnoreMenuShortcuts: (ignore: boolean) => void;
}

export interface ChromiumRoleWebContentsViewPort {
  setBackgroundColor: (color: string) => void;
  readonly webContents: ChromiumRoleSurfaceWebContentsPort;
  getBounds: () => ChromiumRoleSurfaceBounds;
  getVisible: () => boolean;
  setBounds: (bounds: ChromiumRoleSurfaceBounds) => void;
  setVisible: (visible: boolean) => void;
}

interface ChromiumRoleSurfaceParentContentPort {
  addChildView: (view: ChromiumRoleWebContentsViewPort) => void;
  removeChildView: (view: ChromiumRoleWebContentsViewPort) => void;
}

export interface ChromiumRoleSurfaceNativeWindowPort {
  readonly id: number;
  isDestroyed: () => boolean;
}

export interface ChromiumRoleSurfaceParentPort {
  readonly id: number;
  readonly contentView: ChromiumRoleSurfaceParentContentPort;
  /** Exact Electron BaseWindow for native popup and extension tab ownership. */
  readonly nativeWindow?: ChromiumRoleSurfaceNativeWindowPort;
  isDestroyed: () => boolean;
}

export interface ChromiumWebContentsViewFactoryPort {
  create: (options: Readonly<{
    webPreferences: SandboxedRemoteContentWebPreferences & Readonly<{
      session: ChromiumRoleSessionPort;
    }>;
  }>) => ChromiumRoleWebContentsViewPort;
}

export interface ChromiumRoleSessionOwnerPort {
  reparentExtensionSurface?: (
    handle: ChromiumRoleSessionHandle,
    previous: ChromiumRoleExtensionSurfacePort,
    next: ChromiumRoleExtensionSurfacePort
  ) => void;
  prepareExtensions?: (
    handle: ChromiumRoleSessionHandle,
    surface?: ChromiumRoleExtensionSurfacePort
  ) => Promise<void>;
  retireExtensionSurface?: (
    handle: ChromiumRoleSessionHandle,
    surface: ChromiumRoleExtensionSurfacePort,
    alreadyDestroyed: boolean
  ) => void;
  ensure: (
    roleId: string,
    rolePaths: RolePathsRecord
  ) => ChromiumRoleSessionHandle;
  releaseRole: (
    roleId: string,
    chromiumUserDataDir: string
  ) => Promise<boolean>;
  dispose: () => Promise<void>;
}

export interface ChromiumRoleSurfaceNativeAttachmentInput {
  readonly roleId: string;
  readonly generation: number;
  readonly parent: ChromiumRoleSurfaceParentPort;
  readonly isCancelled: () => boolean;
  readonly attach: () => void;
  readonly detach: () => void;
  /** Optional exact physical host lane used by the Windows child HWND owner. */
  readonly view?: ChromiumRoleWebContentsViewPort;
  readonly attachTo?: (physicalParent: ChromiumRoleSurfaceParentPort) => void;
}

export interface ChromiumRoleSurfaceNativeReparentInput {
  readonly roleId: string;
  readonly generation: number;
  readonly sourceParent: ChromiumRoleSurfaceParentPort;
  readonly targetParent: ChromiumRoleSurfaceParentPort;
  readonly isCancelled: () => boolean;
  readonly detachSource: () => void;
  readonly attachTarget: () => void;
  readonly detachTarget: () => void;
  readonly restoreSource: () => void;
  readonly view?: ChromiumRoleWebContentsViewPort;
  readonly attachTargetTo?: (
    physicalParent: ChromiumRoleSurfaceParentPort
  ) => void;
  readonly restoreSourceTo?: (
    physicalParent: ChromiumRoleSurfaceParentPort
  ) => void;
}

export interface ChromiumRoleSurfaceNativePresentationInput {
  readonly roleId: string;
  readonly generation: number;
  readonly parent: ChromiumRoleSurfaceParentPort;
  readonly physicalParent: ChromiumRoleSurfaceParentPort;
  readonly view: ChromiumRoleWebContentsViewPort;
}

export interface ChromiumRoleSurfaceNativeRetirementInput
  extends ChromiumRoleSurfaceNativePresentationInput {
  readonly detach: () => void;
}

export interface ChromiumRoleSurfaceNativeAttachmentPort {
  attach: (input: ChromiumRoleSurfaceNativeAttachmentInput) => Promise<void>;
  initialLoadCommitted?: (
    roleId: string,
    generation: number,
    parent: ChromiumRoleSurfaceParentPort
  ) => void;
  reparent: (input: ChromiumRoleSurfaceNativeReparentInput) => Promise<void>;
  retire: (
    roleId: string,
    generation: number,
    parent: ChromiumRoleSurfaceParentPort,
    physical?: ChromiumRoleSurfaceNativeRetirementInput
  ) => Promise<void>;
  syncPresentation?: (
    input: ChromiumRoleSurfaceNativePresentationInput
  ) => void;
}
