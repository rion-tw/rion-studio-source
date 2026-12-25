import type { MenuItemConstructorOptions } from "electron";
import type { ElectronCoreCommandPort } from "./coreApiDispatcher";
import type { ElectronFocusedRuntimeShortcutTarget } from
  "./electronFocusedApplicationShortcutController";

/** Browsers use 1–8 for a position and 9 for the last tab; so does this. */
const LAST_TAB_POSITION = 9;

/** Resolves a position to a visible tab of one exact focused game window. */
export async function activateRuntimeTabAtPosition(input: Readonly<{
  core: ElectronCoreCommandPort;
  target: ElectronFocusedRuntimeShortcutTarget | null;
  position: number;
  activate: (tabId: string) => Promise<void>;
}>): Promise<void> {
  const { target } = input;
  if (!target) return;
  const snapshot = await input.core.invoke({ type: "appSnapshot" });
  const window = snapshot.logicalWindows.find((candidate) =>
    candidate.windowId === target.windowId &&
    candidate.windowGeneration === target.windowGeneration);
  const tabs = window?.tabs.filter((tab) => !tab.hidden) ?? [];
  const tab = input.position === LAST_TAB_POSITION ? tabs.at(-1) : tabs[input.position - 1];
  if (!tab || tab.id === window?.activeTabId) return;
  await input.activate(tab.id);
}

/**
 * The menu sees a chord only after the page declined it, so a Macro that owns
 * the same chord keeps working.
 */
export function createRuntimeTabPositionMenu(
  platform: "darwin" | "win32",
  activate: (position: number, focusedWindow?: Electron.BaseWindow) => void
): MenuItemConstructorOptions {
  const modifier = platform === "darwin" ? "Command" : "Ctrl";
  return {
    label: platform === "darwin" ? "Go to Tab" : "&Go to Tab",
    submenu: Array.from({ length: LAST_TAB_POSITION }, (_, index) => index + 1).map((position) => ({
      accelerator: `${modifier}+${position}`,
      label: position === LAST_TAB_POSITION ? "Last Tab" : `Tab ${position}`,
      click: (_item, focusedWindow) => activate(position, focusedWindow)
    }))
  };
}
