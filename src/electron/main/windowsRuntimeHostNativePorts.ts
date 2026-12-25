import type { Buffer } from "node:buffer";

import type {
  BrowserWindow,
  MouseInputEvent,
  BrowserWindowConstructorOptions
} from "electron";

import type { ChromiumRoleSurfaceBounds } from "./chromiumRoleSurfacePorts";
import type { ChromiumRuntimeHostPort } from "./chromiumRuntimeHostPorts";
import type { WindowsRuntimeHostProjection } from "../../shared/windowsRuntimeHost";
import type { WindowsRuntimeForegroundReadback } from "./windowsRuntimeWindowState";

/** One synchronous, exact-parent background maximize; never a focus claim. */
export interface WindowsRuntimeInactivePresentationPort {
  readWindowsRuntimeForeground: (handle: Buffer) => WindowsRuntimeForegroundReadback;
  maximizeWindowsRuntimeParentInactive: (
    handle: Buffer, expectedParentIdentity: string
  ) => WindowsRuntimeForegroundReadback;
}

export interface RuntimeHostSessionPort {
  readonly storagePath: string | null;
  setBluetoothPairingHandler: (
    handler: (
      details: unknown,
      callback: (response: Readonly<{ confirmed: false }>) => void
    ) => void
  ) => void;
  setDevicePermissionHandler: (handler: () => false) => void;
  setDisplayMediaRequestHandler: (
    handler: (request: unknown, callback: (streams: object) => void) => void
  ) => void;
  setPermissionCheckHandler: (handler: () => false) => void;
  setPermissionRequestHandler: (
    handler: (
      contents: unknown,
      permission: string,
      callback: (granted: false) => void
    ) => void
  ) => void;
}

export interface RuntimeHostWebContentsEventMap {
  readonly "before-mouse-event": (
    event: RuntimeHostPreventableEvent,
    input: MouseInputEvent
  ) => void;
  readonly "before-input-event": (
    event: RuntimeHostPreventableEvent,
    input: RuntimeHostInputEvent
  ) => void;
  readonly "did-finish-load": () => void;
  readonly "did-fail-load": (
    event: unknown,
    errorCode: number,
    errorDescription: string,
    validatedUrl: string,
    isMainFrame: boolean,
    frameProcessId: number,
    frameRoutingId: number
  ) => void;
  readonly "render-process-gone": (event: unknown, details: unknown) => void;
  readonly "ipc-message": (
    event: unknown,
    channel: string,
    ...args: unknown[]
  ) => void;
  readonly "will-attach-webview": (event: RuntimeHostPreventableEvent) => void;
  readonly "will-navigate": (event: RuntimeHostPreventableEvent, url: string) => void;
  readonly "will-redirect": (
    event: RuntimeHostPreventableEvent,
    url: string,
    isInPlace: boolean,
    isMainFrame: boolean,
    frameProcessId: number,
    frameRoutingId: number
  ) => void;
}

export interface RuntimeHostInputEvent {
  readonly alt: boolean;
  readonly code: string;
  readonly control: boolean;
  readonly isAutoRepeat: boolean;
  readonly key: string;
  readonly meta: boolean;
  readonly shift: boolean;
  readonly type: "keyDown" | "keyUp";
}

export interface RuntimeHostWindowEventMap {
  readonly "page-title-updated": (event: RuntimeHostPreventableEvent) => void;
  readonly blur: () => void;
  readonly close: (event: RuntimeHostPreventableEvent) => void;
  readonly closed: () => void;
  readonly "enter-full-screen": () => void;
  readonly focus: () => void;
  readonly hide: () => void;
  readonly "leave-full-screen": () => void;
  readonly maximize: () => void;
  readonly minimize: () => void;
  readonly move: () => void;
  readonly "ready-to-show": () => void;
  readonly resize: () => void;
  readonly restore: () => void;
  readonly show: () => void;
  readonly unmaximize: () => void;
  readonly unresponsive: () => void;
}

export interface RuntimeHostPreventableEvent {
  preventDefault: () => void;
}

export interface WindowsRuntimeHostWebContentsPort {
  focus: () => void;
  setIgnoreMenuShortcuts: (ignore: boolean) => void;
  readonly session: RuntimeHostSessionPort;
  getURL: () => string;
  send: (channel: string, projection: WindowsRuntimeHostProjection) => void;
  on: <EventName extends keyof RuntimeHostWebContentsEventMap>(
    event: EventName,
    listener: RuntimeHostWebContentsEventMap[EventName]
  ) => unknown;
  removeListener: <EventName extends keyof RuntimeHostWebContentsEventMap>(
    event: EventName,
    listener: RuntimeHostWebContentsEventMap[EventName]
  ) => unknown;
  setWindowOpenHandler: (
    handler: (details: Readonly<{ url: string }>) => Readonly<{ action: "deny" }>
  ) => void;
}

export interface WindowsRuntimeHostWindowPort {
  setAlwaysOnTop: (value: boolean) => void;
  setBounds?: (bounds: ChromiumRoleSurfaceBounds) => void;
  setIgnoreMouseEvents?: (ignore: boolean) => void;
  readonly id: number;
  readonly contentView: ChromiumRuntimeHostPort["contentView"];
  readonly webContents: WindowsRuntimeHostWebContentsPort;
  close: () => void;
  destroy: () => void;
  focus: () => void;
  getBounds: () => ChromiumRoleSurfaceBounds;
  getContentBounds: () => ChromiumRoleSurfaceBounds;
  getNativeWindowHandle: () => Buffer;
  getNormalBounds: () => ChromiumRoleSurfaceBounds;
  hide: () => void;
  isDestroyed: () => boolean;
  isFocused: () => boolean;
  isFullScreen: () => boolean;
  isMaximized: () => boolean;
  isMinimized: () => boolean;
  isVisible: () => boolean;
  loadFile: (path: string) => Promise<void>;
  maximize: () => void;
  minimize: () => void;
  on: <EventName extends keyof RuntimeHostWindowEventMap>(
    event: EventName,
    listener: RuntimeHostWindowEventMap[EventName]
  ) => unknown;
  removeListener: <EventName extends keyof RuntimeHostWindowEventMap>(
    event: EventName,
    listener: RuntimeHostWindowEventMap[EventName]
  ) => unknown;
  setFullScreen: (fullscreen: boolean) => void;
  show: () => void;
  showInactive: () => void;
  unmaximize: () => void;
}

export interface WindowsRuntimeShortcutOwnerReceipt {
  readonly ownerRevision: string;
  readonly registered: boolean;
  readonly uiThreadId: number;
}

export interface WindowsRuntimeShortcutOwnerDiagnostic {
  readonly foregroundMatches: number;
  readonly hookCallbacks: number;
  readonly ownerRevision: string;
  readonly uiThreadId: number;
}

export interface WindowsRuntimeShortcutOwnerDiagnosticPort {
  readWindowsRuntimeShortcutOwner: (
    parentHandle: Buffer
  ) => WindowsRuntimeShortcutOwnerDiagnostic;
}

/** Physical-input evidence owner. It observes keys; it captures none. */
export interface WindowsRuntimeShortcutOwnerPort {
  registerWindowsRuntimeShortcutOwner: (
    parentHandle: Buffer,
    ownerRevision: string
  ) => WindowsRuntimeShortcutOwnerReceipt;
  unregisterWindowsRuntimeShortcutOwner: (
    parentHandle: Buffer,
    ownerRevision: string
  ) => WindowsRuntimeShortcutOwnerReceipt;
}

export interface WindowsRuntimeHostDisplayResolverPort {
  displayMatching: (bounds: ChromiumRoleSurfaceBounds) => Readonly<{
    id: number;
    workArea: ChromiumRoleSurfaceBounds;
  }>;
}

export interface WindowsBrowserWindowFactoryPort {
  bindChrome?: (parent: WindowsRuntimeHostWindowPort, chrome: import("./windowsRuntimeHostChromeController").WindowsRuntimeHostChromeController, windowId: string) => void;
  createResizeIndicators?: (parent: WindowsRuntimeHostWindowPort) => import("./windowsWorkspaceResizeIndicators").WorkspaceResizeIndicatorPort;
  create: (options: BrowserWindowConstructorOptions) => WindowsRuntimeHostWindowPort;
}

export type ElectronBrowserWindowConstructor = new (
  options: BrowserWindowConstructorOptions
) => BrowserWindow;
