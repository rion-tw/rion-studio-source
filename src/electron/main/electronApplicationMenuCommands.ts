import type { BaseWindow, Menu, MenuItemConstructorOptions } from "electron";
import type { ApplicationShortcutCommand } from "../../shared/types";

export interface ElectronApplicationMenuPort {
  buildFromTemplate: (template: MenuItemConstructorOptions[]) => Menu;
  setApplicationMenu: (menu: Menu | null) => void;
}

export type ElectronApplicationMenuShortcut = (
  command: ApplicationShortcutCommand, focusedWindow?: BaseWindow
) => void;

const QUICK_OPEN_MENU_ID = "rion-game-window-quick-open";
const FULLSCREEN_MENU_ID = "rion-game-window-fullscreen";

/** Native menus share command routing; only accelerators and presentation differ. */
export function createElectronApplicationMenuCommands(
  platform: "darwin" | "win32",
  applicationName: string,
  executeShortcut: ElectronApplicationMenuShortcut,
  captureScreenshot: (focusedWindow?: BaseWindow) => void
): Readonly<{
  newWindow: MenuItemConstructorOptions;
  quickOpen: MenuItemConstructorOptions;
  quit: MenuItemConstructorOptions;
  screenshot: MenuItemConstructorOptions;
  view: MenuItemConstructorOptions[];
}> {
  const macos = platform === "darwin";
  const modifier = macos ? "Command" : "Ctrl";
  const command = (
    action: ApplicationShortcutCommand,
    key: string,
    label: string,
    windowsLabel = label
  ): MenuItemConstructorOptions => ({
    accelerator: `${modifier}+${key}`,
    label: macos ? label : windowsLabel,
    click: (_item, focusedWindow) => executeShortcut(action, focusedWindow)
  });
  const fullscreen = {
    ...command("toggleFullscreen", "F", "Toggle Full Screen"), id: FULLSCREEN_MENU_ID
  };
  if (macos) fullscreen.accelerator = "Control+Command+F";
  else {
    // Function keys belong to game input and managed Macro shortcuts.
    delete fullscreen.accelerator;
    fullscreen.label = "Toggle &Full Screen";
  }
  return {
    quickOpen: { id: QUICK_OPEN_MENU_ID, label: "Quick Open" },
    newWindow: command("newGameWindow", "N", "New Game Window", "&New Game Window"),
    quit: command("quitApplication", "Q", `Quit ${applicationName}`, "E&xit Rion Studio"),
    screenshot: {
      accelerator: `${modifier}+Shift+S`,
      label: macos ? "Save Game Screenshot" : "Save Game &Screenshot",
      click: (_item, focusedWindow) => captureScreenshot(focusedWindow)
    },
    view: [
      command("zoomReset", "0", "Actual Size", "Actual Si&ze"),
      command("zoomIn", "Plus", "Zoom In", "Zoom &In"),
      command("zoomOut", "-", "Zoom Out", "Zoom &Out"),
      { type: "separator" },
      fullscreen
    ]
  };
}

/**
 * An extension page has no Quick Open and no full screen. Zoom stays available,
 * because it applies to the page itself.
 */
export function setGameWindowMenuItemsEnabled(
  menu: Pick<Menu, "getMenuItemById"> | null,
  enabled: boolean
): void {
  for (const id of [QUICK_OPEN_MENU_ID, FULLSCREEN_MENU_ID]) {
    const item = menu?.getMenuItemById(id);
    if (item) item.enabled = enabled;
  }
}
