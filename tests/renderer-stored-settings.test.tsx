// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useStoredSettings } from "../src/renderer/src/hooks/useStoredSettings";
import type { RionStudioApi } from "../src/shared/api";
import { DEFAULT_GAME_BROWSER_SETTINGS } from "../src/shared/browserFonts";
import { DEFAULT_MACRO_SETTINGS } from "../src/shared/macroSettings";
import type { GameBrowserSettings, RuntimeWindowPreferences } from "../src/shared/types";

const storedPreferences: RuntimeWindowPreferences = {
  alwaysHideTabCloseButton: false,
  alwaysOnTop: false,
  alwaysShowToolbarInFullScreen: false,
  restoreGameWindowsOnStartup: true
};

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "rionStudio");
});

function installBridge(overrides: Partial<RionStudioApi> = {}) {
  const store = {
    preferences: storedPreferences,
    settings: {
      ...DEFAULT_GAME_BROWSER_SETTINGS,
      macroBadgePosition: { horizontal: 12, vertical: 34 }
    } as unknown as GameBrowserSettings
  };
  window.rionStudio = {
    getGameBrowserSettings: vi.fn(async () => store.settings),
    getMacroSettings: vi.fn(async () => DEFAULT_MACRO_SETTINGS),
    getRuntimeWindowPreferences: vi.fn(async () => store.preferences),
    onRuntimeWindowPreferencesChanged: vi.fn(() => () => undefined),
    updateGameBrowserSettings: vi.fn(async (next: GameBrowserSettings) => (store.settings = next)),
    updateRuntimeWindowPreferences: vi.fn(async (next: RuntimeWindowPreferences) => (store.preferences = next)),
    ...overrides
  } as unknown as RionStudioApi;
  return store;
}

describe("useStoredSettings", () => {
  it("writes fonts over the stored settings when the initial read failed", async () => {
    const onError = vi.fn();
    const store = installBridge();
    vi.mocked(window.rionStudio.getGameBrowserSettings).mockRejectedValueOnce(new Error("busy"));
    const stored = store.settings;
    const { result } = renderHook(() => useStoredSettings({ enabled: true, onError }));
    await waitFor(() => expect(onError).toHaveBeenCalledOnce());

    await act(() => result.current.updateFontSmoothing(false));

    expect(store.settings).toEqual({ ...stored, fonts: { ...stored.fonts, fontSmoothingEnabled: false } });
    expect(result.current.gameBrowserSettings).toBe(store.settings);
  });

  it("loads the other settings when one read fails", async () => {
    const onError = vi.fn();
    const store = installBridge({ getMacroSettings: vi.fn().mockRejectedValue(new Error("busy")) });
    store.preferences = { ...storedPreferences, alwaysHideTabCloseButton: true };
    const { result } = renderHook(() => useStoredSettings({ enabled: true, onError }));

    await waitFor(() => expect(onError).toHaveBeenCalledOnce());
    expect(result.current.gameBrowserSettings).toBe(store.settings);
    expect(result.current.runtimeWindowPreferences.alwaysHideTabCloseButton).toBe(true);
  });

  it("shows a native menu change at once and drops an older read in flight", async () => {
    let publish: ((next: RuntimeWindowPreferences) => void) | undefined;
    let finishRead: ((next: RuntimeWindowPreferences) => void) | undefined;
    const unsubscribe = vi.fn();
    installBridge({
      getRuntimeWindowPreferences: vi.fn(() => new Promise<RuntimeWindowPreferences>((resolve) => { finishRead = resolve; })),
      onRuntimeWindowPreferencesChanged: vi.fn((callback) => { publish = callback; return unsubscribe; })
    });
    const onError = vi.fn();
    const { result, unmount } = renderHook(() => useStoredSettings({ enabled: true, onError }));

    act(() => publish?.({ ...storedPreferences, alwaysShowToolbarInFullScreen: true }));
    await act(async () => finishRead?.(storedPreferences));

    expect(result.current.runtimeWindowPreferences.alwaysShowToolbarInFullScreen).toBe(true);
    unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("keeps a window preference that the native menu changed", async () => {
    const onError = vi.fn();
    const store = installBridge();
    const { result } = renderHook(() => useStoredSettings({ enabled: true, onError }));
    await waitFor(() => expect(result.current.gameBrowserSettings).toBe(store.settings));

    store.preferences = { ...storedPreferences, alwaysShowToolbarInFullScreen: true };
    await act(() => result.current.patchRuntimeWindowPreferences({ alwaysHideTabCloseButton: true }));

    const expected = { ...storedPreferences, alwaysHideTabCloseButton: true, alwaysShowToolbarInFullScreen: true };
    expect(store.preferences).toEqual(expected);
    expect(result.current.runtimeWindowPreferences).toEqual(expected);
  });

  it("shows a window preference changed elsewhere once the window is focused again", async () => {
    const onError = vi.fn();
    const store = installBridge();
    const { result } = renderHook(() => useStoredSettings({ enabled: true, onError }));
    await waitFor(() => expect(result.current.gameBrowserSettings).toBe(store.settings));

    store.preferences = { ...storedPreferences, alwaysShowToolbarInFullScreen: true };
    window.dispatchEvent(new Event("focus"));

    await waitFor(() => expect(result.current.runtimeWindowPreferences.alwaysShowToolbarInFullScreen).toBe(true));
  });

  it("shows a tools button position dragged in a role once the window is focused again", async () => {
    const onError = vi.fn();
    const store = installBridge();
    const { result } = renderHook(() => useStoredSettings({ enabled: true, onError }));
    await waitFor(() => expect(result.current.gameBrowserSettings).toBe(store.settings));

    const dragged = { xBasisPoints: 2_500, yBasisPoints: 7_500 };
    store.settings = { ...store.settings, macroToolButtonPosition: dragged };
    window.dispatchEvent(new Event("focus"));

    await waitFor(() => expect(result.current.gameBrowserSettings.macroToolButtonPosition).toEqual(dragged));
  });

  it("does not let a focus read replace a setting saved after it started", async () => {
    const store = installBridge({
      patchGameBrowserSettings: vi.fn(async (patch) => (store.settings = { ...store.settings, ...patch }))
    });
    const { result } = renderHook(() => useStoredSettings({ enabled: true, onError: vi.fn() }));
    await waitFor(() => expect(result.current.gameBrowserSettings).toBe(store.settings));

    let finishRead = (_settings: GameBrowserSettings): void => undefined;
    const beforeSave = store.settings;
    vi.mocked(window.rionStudio.getGameBrowserSettings)
      .mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(window.rionStudio.getGameBrowserSettings).toHaveBeenCalledTimes(2));
    const macroToolButtonPosition = { xBasisPoints: 10_000, yBasisPoints: 5_000 };
    const saved = result.current.patchGameBrowserSettings({ macroToolButtonPosition });
    await act(async () => { finishRead(beforeSave); await saved; });

    expect(result.current.gameBrowserSettings.macroToolButtonPosition).toEqual(macroToolButtonPosition);
  });
});
