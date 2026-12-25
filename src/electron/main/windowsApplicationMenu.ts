import {
  createElectronApplicationMenuCommands,
  type ElectronApplicationMenuPort,
  type ElectronApplicationMenuShortcut
} from "./electronApplicationMenuCommands";
import type { BaseWindow } from "electron";
import { createRuntimeTabPositionMenu } from "./runtimeTabIndexShortcut";

export type WindowsApplicationMenuPort = ElectronApplicationMenuPort;
export type WindowsApplicationMenuShortcut = ElectronApplicationMenuShortcut;

/**
 * Installs native accelerators without letting Electron roles bypass the
 * authenticated application-shortcut controller. The renderer close button
 * remains a hide action; native quit enters the same unsaved-change handshake.
 */
export function installWindowsApplicationMenu(
  menu: WindowsApplicationMenuPort,
  executeShortcut: WindowsApplicationMenuShortcut,
  activateAdjacent: (direction: "next" | "previous", focusedWindow?: BaseWindow) => void,
  activateTabAt: (position: number, focusedWindow?: BaseWindow) => void,
  captureScreenshot: (focusedWindow?: BaseWindow) => void
): void {
  const commands = createElectronApplicationMenuCommands(
    "win32", "Rion Studio", executeShortcut, captureScreenshot
  );
  // Preserve v8.4's Equal and numpad chords. Hidden native menu accelerators
  // remain registered on Windows and share the exact focused-window callback.
  const zoomAliases = [["=", 1], ["numadd", 1], ["numsub", 2], ["num0", 0]] as const;
  const applicationMenu = menu.buildFromTemplate([
    {
      label: "&File",
      submenu: [commands.newWindow, { type: "separator" }, commands.quit]
    },
    { role: "editMenu" },
    {
      label: "&View",
      submenu: [...commands.view, { type: "separator" },
        { label: "Next Tab",
          click: (_item, focusedWindow) => activateAdjacent("next", focusedWindow) },
        { label: "Previous Tab",
          click: (_item, focusedWindow) => activateAdjacent("previous", focusedWindow) },
        createRuntimeTabPositionMenu("win32", activateTabAt),
        commands.screenshot,
        ...zoomAliases.map(([key, index]) => ({ ...commands.view[index],
          accelerator: `Ctrl+${key}`, visible: false }))]
    },
    { role: "windowMenu" }
  ]);
  menu.setApplicationMenu(applicationMenu);
}
