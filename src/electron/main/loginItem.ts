import type { LoginItemState } from "../../shared/desktopCompanion";
import { RionBridgeError } from "../ipc/errors";

export interface LoginItemApplication {
  readonly isPackaged: boolean;
  getLoginItemSettings: () => Readonly<{
    executableWillLaunchAtLogin?: boolean;
    openAtLogin: boolean;
    status?: string;
  }>;
  setLoginItemSettings: (settings: { openAtLogin: boolean }) => void;
}

/** A development build would register the Electron binary, so it stays unavailable. */
export function readLoginItem(
  application: LoginItemApplication,
  platform: "darwin" | "win32"
): LoginItemState {
  if (!application.isPackaged) return "unavailable";
  const settings = application.getLoginItemSettings();
  if (platform === "darwin" && settings.status === "requires-approval") return "requires-approval";
  if (!settings.openAtLogin) return "off";
  // Task Manager can disable the entry while its registry value remains.
  return platform === "win32" && settings.executableWillLaunchAtLogin === false
    ? "requires-approval"
    : "on";
}

export function writeLoginItem(
  application: LoginItemApplication,
  platform: "darwin" | "win32",
  enabled: boolean
): LoginItemState {
  if (application.isPackaged) application.setLoginItemSettings({ openAtLogin: enabled });
  const state = readLoginItem(application, platform);
  const applied = enabled ? state === "on" || state === "requires-approval" : state === "off";
  if (!applied) {
    throw new RionBridgeError({
      code: "LOGIN_ITEM_UPDATE_FAILED",
      message: "The system did not change whether Rion Studio opens at login."
    });
  }
  return state;
}
