import type { Screen } from "electron";

import { normalizeRionBridgeError } from "../ipc/errors";
import { ElectronDisplayTopologyController } from
  "./electronDisplayTopologyController";

/** Installs the event-bound native screen projection and its semantic revision. */
export function startElectronDisplayTopology(
  screen: Pick<Screen, "getAllDisplays" | "getPrimaryDisplay" | "on" | "removeListener">,
  onError: (error: ReturnType<typeof normalizeRionBridgeError>) => void
): ElectronDisplayTopologyController {
  const refresh = (cause: string): void => {
    try {
      controller.refresh(cause);
    } catch (error) {
      onError(normalizeRionBridgeError(
        error,
        "ELECTRON_DISPLAY_TOPOLOGY_REFRESH_FAILED"
      ));
    }
  };
  const onDisplayAdded = (): void => refresh("screen-display-added");
  const onDisplayRemoved = (): void => refresh("screen-display-removed");
  const onDisplayMetricsChanged = (): void => {
    refresh("screen-display-metrics-changed");
  };
  const controller = new ElectronDisplayTopologyController({
    capture: () => ({
      displays: screen.getAllDisplays(),
      primaryDisplayId: screen.getPrimaryDisplay().id
    }),
    onListenerError: (error) => onError(normalizeRionBridgeError(
      error,
      "ELECTRON_DISPLAY_TOPOLOGY_LISTENER_FAILED"
    )),
    // A disposed controller rejects refresh(); a later display change must not
    // turn that rejection into a shell error that reveals the main window.
    onDispose: () => {
      screen.removeListener("display-added", onDisplayAdded);
      screen.removeListener("display-removed", onDisplayRemoved);
      screen.removeListener("display-metrics-changed", onDisplayMetricsChanged);
    }
  });
  controller.refresh("electron-initial");
  screen.on("display-added", onDisplayAdded);
  screen.on("display-removed", onDisplayRemoved);
  screen.on("display-metrics-changed", onDisplayMetricsChanged);
  return controller;
}
