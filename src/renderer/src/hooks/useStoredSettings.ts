import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";

import { DEFAULT_GAME_BROWSER_SETTINGS } from "../../../shared/browserFonts";
import { DEFAULT_MACRO_SETTINGS } from "../../../shared/macroSettings";
import type {
  GameBrowserSettings,
  GameBrowserSettingsPatch,
  MacroSettings,
  RuntimeWindowPreferences
} from "../../../shared/types";
import { fontsFromFontRowsSave, fontsWithSmoothing } from "../app/gameBrowserFontWrites";
import { LatestRequestGate } from "../app/operationState";

interface UseStoredSettingsOptions {
  enabled: boolean;
  onError: (error: unknown) => void;
}

interface UseStoredSettingsResult {
  gameBrowserSettings: GameBrowserSettings;
  macroSettings: MacroSettings;
  runtimeWindowPreferences: RuntimeWindowPreferences;
  patchGameBrowserSettings: (patch: GameBrowserSettingsPatch) => Promise<GameBrowserSettings>;
  patchRuntimeWindowPreferences: (patch: Partial<RuntimeWindowPreferences>) => Promise<void>;
  setGameBrowserSettings: Dispatch<SetStateAction<GameBrowserSettings>>;
  setMacroSettings: Dispatch<SetStateAction<MacroSettings>>;
  updateFontSmoothing: (enabled: boolean) => Promise<GameBrowserSettings>;
  updateGameBrowserSettings: (settings: GameBrowserSettings) => Promise<GameBrowserSettings>;
  updateMacroSettings: (settings: MacroSettings) => Promise<MacroSettings>;
}

/** Mirrors the settings Core stores and writes them without reverting neighbours. */
export function useStoredSettings({ enabled, onError }: UseStoredSettingsOptions): UseStoredSettingsResult {
  const [gameBrowserSettings, setGameBrowserSettings] = useState<GameBrowserSettings>(DEFAULT_GAME_BROWSER_SETTINGS);
  const [macroSettings, setMacroSettings] = useState<MacroSettings>(DEFAULT_MACRO_SETTINGS);
  const [runtimeWindowPreferences, setRuntimeWindowPreferences] = useState<RuntimeWindowPreferences>({
    alwaysHideTabCloseButton: false,
    alwaysOnTop: false,
    alwaysShowToolbarInFullScreen: false,
    restoreGameWindowsOnStartup: true
  });
  const gameBrowserQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const [windowPreferenceRequests] = useState(() => new LatestRequestGate());

  // One queue for reads and writes, so an older read never replaces a newer write.
  const queueGameBrowserSettings = useCallback((
    operation: () => Promise<GameBrowserSettings>
  ): Promise<GameBrowserSettings> => {
    const result = gameBrowserQueueRef.current.then(async () => {
      const nextSettings = await operation();
      setGameBrowserSettings(nextSettings);
      return nextSettings;
    });
    gameBrowserQueueRef.current = result.catch(() => undefined);
    return result;
  }, []);

  // Each load settles on its own: one failed read must not leave the others at their defaults.
  useEffect(() => {
    if (!enabled) return;
    let isDisposed = false;
    void window.rionStudio.getMacroSettings()
      .then((next) => { if (!isDisposed) setMacroSettings(next); })
      .catch(onError);
    return () => { isDisposed = true; };
  }, [enabled, onError]);

  // Dragging the macro tools button inside a role stores its position without
  // this window, so read again whenever the user returns here.
  useEffect(() => {
    if (!enabled) return;
    const load = (): void => {
      void queueGameBrowserSettings(() => window.rionStudio.getGameBrowserSettings()).catch(onError);
    };
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [enabled, onError, queueGameBrowserSettings]);

  // The macOS application menu writes these too and publishes what it stored;
  // that value is newer than any read still in flight.
  useEffect(() => {
    if (!enabled) return;
    const load = (): void => {
      const request = windowPreferenceRequests.begin();
      void window.rionStudio.getRuntimeWindowPreferences()
        .then((next) => { if (windowPreferenceRequests.isCurrent(request)) setRuntimeWindowPreferences(next); })
        .catch(onError);
    };
    load();
    const unsubscribe = window.rionStudio.onRuntimeWindowPreferencesChanged((next) => {
      windowPreferenceRequests.invalidate();
      setRuntimeWindowPreferences(next);
    });
    window.addEventListener("focus", load);
    return () => {
      windowPreferenceRequests.invalidate();
      unsubscribe();
      window.removeEventListener("focus", load);
    };
  }, [enabled, onError, windowPreferenceRequests]);

  // Whole-object updates come only from the font rows. Queue them behind
  // patches and apply their fonts to what is stored now, so an overlay, badge,
  // or workspace value this window never loaded is not written back.
  const writeGameBrowserFonts = useCallback((
    nextFonts: (latest: GameBrowserSettings) => GameBrowserSettings["fonts"]
  ) => queueGameBrowserSettings(async () => {
    const latest = await window.rionStudio.getGameBrowserSettings();
    return window.rionStudio.updateGameBrowserSettings({ ...latest, fonts: nextFonts(latest) });
  }), [queueGameBrowserSettings]);
  const updateGameBrowserSettings = useCallback(
    (settings: GameBrowserSettings) => writeGameBrowserFonts((latest) => fontsFromFontRowsSave(settings, latest)),
    [writeGameBrowserFonts]
  );
  const updateFontSmoothing = useCallback(
    (smoothing: boolean) => writeGameBrowserFonts((latest) => fontsWithSmoothing(latest, smoothing)),
    [writeGameBrowserFonts]
  );
  const patchGameBrowserSettings = useCallback(
    (patch: GameBrowserSettingsPatch) =>
      queueGameBrowserSettings(() => window.rionStudio.patchGameBrowserSettings(patch)),
    [queueGameBrowserSettings]
  );
  const updateMacroSettings = useCallback(async (settings: MacroSettings): Promise<MacroSettings> => {
    const nextSettings = await window.rionStudio.updateMacroSettings(settings);
    setMacroSettings(nextSettings);
    return nextSettings;
  }, []);
  const patchRuntimeWindowPreferences = useCallback(
    async (patch: Partial<RuntimeWindowPreferences>): Promise<void> => {
      const updated = await window.rionStudio.updateRuntimeWindowPreferences({
        ...await window.rionStudio.getRuntimeWindowPreferences(),
        ...patch
      });
      windowPreferenceRequests.invalidate();
      setRuntimeWindowPreferences(updated);
    },
    [windowPreferenceRequests]
  );

  return {
    gameBrowserSettings,
    macroSettings,
    runtimeWindowPreferences,
    patchGameBrowserSettings,
    patchRuntimeWindowPreferences,
    setGameBrowserSettings,
    setMacroSettings,
    updateFontSmoothing,
    updateGameBrowserSettings,
    updateMacroSettings
  };
}
