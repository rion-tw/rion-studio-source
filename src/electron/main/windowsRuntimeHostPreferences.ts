import type { RuntimeWindowPreferencesRecord } from "../../shared/generated";
import { RionBridgeError } from "../ipc/errors";

interface WindowsRuntimeHostPreferenceTarget {
  readonly native: { setAlwaysOnTop: (alwaysOnTop: boolean) => void };
  readonly chrome: {
    applyPreferences: (preferences: RuntimeWindowPreferencesRecord) => Promise<void>;
  };
}

export function requireWindowsHostPreferences(preferences: RuntimeWindowPreferencesRecord): void {
  if (typeof preferences.alwaysShowToolbarInFullScreen !== "boolean" ||
      typeof preferences.alwaysOnTop !== "boolean") {
    throw new RionBridgeError({
      code: "ELECTRON_RUNTIME_HOST_PREFERENCES_INVALID",
      message: "Core supplied invalid runtime-window preferences."
    });
  }
}

/** Applies one Core preference set to the exact window and its tab strip. */
export async function applyWindowsHostPreferences(
  host: WindowsRuntimeHostPreferenceTarget,
  preferences: RuntimeWindowPreferencesRecord
): Promise<void> {
  host.native.setAlwaysOnTop(preferences.alwaysOnTop);
  await host.chrome.applyPreferences(preferences);
}
