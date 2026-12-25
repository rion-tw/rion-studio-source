import type { ChromiumRoleSurfaceWebContentsPort } from
  "./chromiumRoleSurfacePorts";
import type { ChromiumRoleSurfaceListeners } from
  "./chromiumRoleSurfaceRegistryTypes";

/** Subscribes one role surface's exact listener set to its WebContents. */
export function installChromiumRoleSurfaceListeners(
  contents: ChromiumRoleSurfaceWebContentsPort,
  listeners: ChromiumRoleSurfaceListeners
): void {
  contents.on("before-input-event", listeners.beforeInputEvent);
  contents.on("did-create-window", listeners.didCreateWindow);
  contents.on("did-start-navigation", listeners.didStartNavigation);
  contents.on("did-navigate", listeners.didNavigate);
  contents.on("will-attach-webview", listeners.willAttachWebview);
  contents.on("will-navigate", listeners.willNavigate);
  contents.on("will-redirect", listeners.willRedirect);
  contents.on("did-finish-load", listeners.didFinishLoad);
  contents.on("did-stop-loading", listeners.didStopLoading);
  // Native WebContents events observe failures without replacing Chromium's
  // extension network delegate (any session.webRequest listener bypasses DNR).
  contents.on("did-fail-provisional-load", listeners.didFailProvisionalLoad);
  contents.on("did-fail-load", listeners.didFailLoad);
  contents.on("destroyed", listeners.destroyed);
  contents.on("render-process-gone", listeners.renderProcessGone);
  contents.on("unresponsive", listeners.unresponsive);
  contents.on("responsive", listeners.responsive);
}

/** Removes the load/navigation listeners once the initial load is terminal. */
export function removeChromiumRoleSurfaceLoadListeners(
  contents: ChromiumRoleSurfaceWebContentsPort,
  listeners: ChromiumRoleSurfaceListeners
): void {
  contents.removeListener("did-finish-load", listeners.didFinishLoad);
  contents.removeListener("did-navigate", listeners.didNavigate);
  contents.removeListener("did-stop-loading", listeners.didStopLoading);
  contents.removeListener("did-fail-provisional-load", listeners.didFailProvisionalLoad);
  contents.removeListener("did-fail-load", listeners.didFailLoad);
}

/** Removes every listener installed by `installChromiumRoleSurfaceListeners`. */
export function removeChromiumRoleSurfaceListeners(
  contents: ChromiumRoleSurfaceWebContentsPort,
  listeners: ChromiumRoleSurfaceListeners
): void {
  removeChromiumRoleSurfaceLoadListeners(contents, listeners);
  contents.removeListener("before-input-event", listeners.beforeInputEvent);
  contents.removeListener("did-create-window", listeners.didCreateWindow);
  contents.removeListener("did-start-navigation", listeners.didStartNavigation);
  contents.removeListener("will-attach-webview", listeners.willAttachWebview);
  contents.removeListener("will-navigate", listeners.willNavigate);
  contents.removeListener("will-redirect", listeners.willRedirect);
  contents.removeListener("destroyed", listeners.destroyed);
  contents.removeListener("render-process-gone", listeners.renderProcessGone);
  contents.removeListener("unresponsive", listeners.unresponsive);
  contents.removeListener("responsive", listeners.responsive);
}
