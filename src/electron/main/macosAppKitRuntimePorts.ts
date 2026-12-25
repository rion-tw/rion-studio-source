import type { BaseWindow, BaseWindowConstructorOptions } from "electron";

import type {
  AppKitRuntimeHostObservationRecord,
  AppKitRuntimeWorkspaceDividerLayoutRecord,
  DisplayInfoRecord
} from "../../shared/generated";
import type { RuntimeTabStripLabels } from "../../shared/runtimeTabStripLabels";
import type { ChromiumRoleSurfaceBounds } from "./chromiumRoleSurfacePorts";
import type { ChromiumRuntimeHostPort } from "./chromiumRuntimeHostPorts";
import type { RawAppKitFullscreenToolbarState } from
  "./macosAppKitFullscreenToolbarObservation";
import type { RawAppKitRuntimeContentLayout } from
  "./macosAppKitRuntimeHostValidation";

export type MacosAppKitNativeEventListener = (...arguments_: unknown[]) => void;

export interface AppKitRuntimeHostIdentity {
  readonly logicalWindowId: string;
  readonly launchGeneration: string;
  readonly nativeGeneration: number;
}

export interface RawAppKitDesktopE2ETitlebarGeometry {
  readonly rootMinX: number;
  readonly rootWidth: number;
  readonly tabMinX: number;
  readonly tabMinY: number;
  readonly tabMaxX: number;
  readonly tabMaxY: number;
  readonly windowNameMaxX: number;
  readonly trafficLightsMaxX: number;
  readonly fullscreenControlMinX: number;
  readonly fullscreenControlMinY: number;
  readonly fullscreenControlWidth: number;
  readonly fullscreenControlHeight: number;
  readonly titleHidden: boolean;
  readonly valid: boolean;
}

export interface RawAppKitDesktopE2ETabAnchor {
  readonly x: number;
  readonly y: number;
}

export type RawAppKitTabStripLabels = Readonly<Pick<RuntimeTabStripLabels,
  "closeTab" | "openLauncher" | "playingAudio" | "scrollLeft" | "scrollRight" |
  "statusActivating" | "statusDegraded" | "statusFailed" | "tabMuted">>;

type AppKitTabProjectionReceipt = Readonly<{
  projectionRevision: string;
  tabCount: number;
  activeTabId?: string;
}>;

export interface RawNativeAppKitRuntimeHost {
  containsDragPoint?: (expected: AppKitRuntimeHostIdentity, x: number, y: number) => boolean;
  dragAnchor?: (expected: AppKitRuntimeHostIdentity, tabId: string, x: number, y: number) => Readonly<{ x: number; y: number }>;
  readonly logicalWindowId: string;
  readonly launchGeneration: string;
  readonly nativeGeneration: number;
  destroy: (expected: AppKitRuntimeHostIdentity) => boolean;
  focusWindow: (expected: AppKitRuntimeHostIdentity) => void;
  snapshotContentLayout: (
    expected: AppKitRuntimeHostIdentity
  ) => RawAppKitRuntimeContentLayout;
  applyWorkspaceSlotLoads?: (expected: AppKitRuntimeHostIdentity, projectionJson: string) => boolean;
  applyTabProjection: (
    expected: AppKitRuntimeHostIdentity,
    projectionRevision: string,
    tabs: ReadonlyArray<Readonly<{
      tabId: string;
      name: string;
      phase: "dormant" | "activating" | "attaching" | "loading" | "ready" | "degraded" | "failed";
      tabType: "role" | "workspace" | "popup";
      workspaceTemplate?: string;
      audible: boolean;
      audioMuted: boolean;
    }>>,
    labels: RawAppKitTabStripLabels,
    activeTabId?: string
  ) => AppKitTabProjectionReceipt;
  /** Takes the next projection revision without ordering or laying out the strip. */
  applyTabMetadata: (
    expected: AppKitRuntimeHostIdentity,
    projectionRevision: string,
    tabs: ReadonlyArray<Readonly<{ tabId: string; audible: boolean; audioMuted: boolean }>>,
    labels: RawAppKitTabStripLabels
  ) => AppKitTabProjectionReceipt;
  restoreLastVerifiedTabProjection?: (
    expected: AppKitRuntimeHostIdentity
  ) => AppKitTabProjectionReceipt;
  retireWorkspaceDividerGesture?: (expected: AppKitRuntimeHostIdentity, gestureId: string) => boolean;
  applyWorkspaceDividerProjection: (
    expected: AppKitRuntimeHostIdentity,
    projectionRevision: string,
    contentBounds: ChromiumRoleSurfaceBounds,
    dividers: readonly AppKitRuntimeWorkspaceDividerLayoutRecord[],
    background: "material" | "black"
  ) => Readonly<{
    projectionRevision: string;
    dividerCount: number;
    contentBounds: ChromiumRoleSurfaceBounds;
  }>;
  restoreLastVerifiedWorkspaceDividerProjection: (
    expected: AppKitRuntimeHostIdentity
  ) => Readonly<{
    projectionRevision: string;
    dividerCount: number;
    contentBounds: ChromiumRoleSurfaceBounds;
  }>;
  prepareFullscreen: (
    expected: AppKitRuntimeHostIdentity,
    fullscreen: boolean
  ) => void;
  /** True while closing this host takes the active fullscreen Space with it. */
  occupiesActiveFullscreenSpace: (expected: AppKitRuntimeHostIdentity) => boolean;
  setFullscreenPolicy: (
    expected: AppKitRuntimeHostIdentity,
    alwaysShow: boolean
  ) => void;
  setTabCloseButtonsHidden: (
    expected: AppKitRuntimeHostIdentity,
    alwaysHide: boolean
  ) => void;
  setRevealLocked: (
    expected: AppKitRuntimeHostIdentity,
    locked: boolean
  ) => void;
  setWindowName: (
    expected: AppKitRuntimeHostIdentity,
    windowName?: string
  ) => void;
  desktopE2eFullscreenToolbarState?: (
    expected: AppKitRuntimeHostIdentity
  ) => RawAppKitFullscreenToolbarState;
  desktopE2eTitlebarGeometry?: (
    expected: AppKitRuntimeHostIdentity
  ) => RawAppKitDesktopE2ETitlebarGeometry;
  desktopE2eTabAnchor?: (
    expected: AppKitRuntimeHostIdentity,
    tabId: string,
    grabRatioX: number,
    grabRatioY: number
  ) => RawAppKitDesktopE2ETabAnchor;
  desktopE2eAccessibilityShowMenu?: (
    expected: AppKitRuntimeHostIdentity,
    tabId: string
  ) => boolean;
  desktopE2eStatusPresentation?: (
    expected: AppKitRuntimeHostIdentity
  ) => number;
}

export interface RawAppKitRuntimeAddon {
  appKitRuntimeAbiVersion: () => number;
  attachAppKitRuntimeHost: (
    nativeViewHandle: Buffer,
    identity: AppKitRuntimeHostIdentity,
    callback: (eventJson: string) => void
  ) => RawNativeAppKitRuntimeHost;
}

export interface MacosAppKitPreventableWindowEvent {
  preventDefault: () => void;
}

export interface MacosAppKitBaseWindowPort {
  setAlwaysOnTop: (value: boolean) => void;
  setBounds?: (bounds: ChromiumRoleSurfaceBounds) => void;
  setIgnoreMouseEvents?: (ignore: boolean) => void;
  setWindowButtonVisibility: (visible: boolean) => void;
  readonly id: number;
  readonly contentView: ChromiumRuntimeHostPort["contentView"] & { setBackgroundColor: (color: string) => void };
  close: () => void;
  destroy: () => void;
  focus: () => void;
  hide: () => void;
  getContentBounds: () => ChromiumRoleSurfaceBounds;
  getNormalBounds: () => ChromiumRoleSurfaceBounds;
  getNativeWindowHandle: () => Buffer;
  isDestroyed: () => boolean;
  isFocused: () => boolean;
  isFullScreen: () => boolean;
  isMaximized: () => boolean;
  isMinimized: () => boolean;
  isVisible: () => boolean;
  maximize: () => void;
  on: (event: string, listener: MacosAppKitNativeEventListener) => unknown;
  removeListener: (event: string, listener: MacosAppKitNativeEventListener) => unknown;
  setFullScreen: (fullscreen: boolean) => void;
  show: () => void;
  showInactive: () => void;
}

export type MacosAppKitDisplayPort = Readonly<DisplayInfoRecord>;

export interface MacosAppKitDisplayResolverPort {
  displayMatching: (bounds: ChromiumRoleSurfaceBounds) => MacosAppKitDisplayPort;
}

export interface MacosAppKitBaseWindowFactoryPort {
  create: (options: BaseWindowConstructorOptions) => MacosAppKitBaseWindowPort;
}

export type ElectronBaseWindowConstructor = new (
  options: BaseWindowConstructorOptions
) => BaseWindow;

export interface AppKitRuntimeActionEvent {
  readonly identity: AppKitRuntimeHostIdentity;
  readonly action: Readonly<Record<string, unknown>>;
  readonly hosts: readonly AppKitRuntimeHostObservationRecord[];
}

export interface AppKitRuntimeLayoutEvent {
  readonly identity: AppKitRuntimeHostIdentity;
  readonly hosts: readonly AppKitRuntimeHostObservationRecord[];
}
