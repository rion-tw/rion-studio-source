// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { BackgroundFrameRateSettingsRow } from "../src/renderer/src/features/settings/BackgroundFrameRateSettingsRow";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import { DEFAULT_GAME_BROWSER_SETTINGS } from "../src/shared/browserFonts";
import type { GameBrowserSettings, GameBrowserSettingsPatch } from "../src/shared/types";

const t: Translator = (key) => en[key] ?? key;

function renderRow(
  onSave: (patch: GameBrowserSettingsPatch) => Promise<GameBrowserSettings>,
  onError = vi.fn(),
  settings: GameBrowserSettings = DEFAULT_GAME_BROWSER_SETTINGS
): HTMLButtonElement {
  render(<BackgroundFrameRateSettingsRow onError={onError} onSave={onSave} settings={settings} t={t} />);
  return screen.getByRole("combobox", { name: en["settings.backgroundFrameRate"] });
}

describe("background frame rate setting", () => {
  beforeAll(() => { Element.prototype.scrollIntoView = vi.fn(); });
  afterEach(cleanup);

  it("is off by default and offers each supported rate", () => {
    const select = renderRow(vi.fn());
    expect(select.textContent).toBe("Full speed");
    fireEvent.click(select);
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Full speed", "30 frames per second", "15 frames per second", "10 frames per second"
    ]);
  });

  it("saves only the chosen rate and waits for that save", async () => {
    let finish: (settings: GameBrowserSettings) => void = () => undefined;
    const onSave = vi.fn(() => new Promise<GameBrowserSettings>((resolve) => { finish = resolve; }));
    const select = renderRow(onSave);
    fireEvent.click(select);
    fireEvent.click(screen.getByRole("option", { name: "15 frames per second" }));
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ backgroundFrameRate: 15 });
    expect(select.disabled).toBe(true);
    finish({ ...DEFAULT_GAME_BROWSER_SETTINGS, backgroundFrameRate: 15 });
    await waitFor(() => expect(select.disabled).toBe(false));
  });

  it("keeps the saved rate and reports a failed save", async () => {
    const failure = new Error("not saved");
    const onError = vi.fn();
    const select = renderRow(vi.fn(async () => { throw failure; }), onError, {
      ...DEFAULT_GAME_BROWSER_SETTINGS, backgroundFrameRate: 30
    });
    fireEvent.click(select);
    fireEvent.click(screen.getByRole("option", { name: "Full speed" }));
    await waitFor(() => expect(onError).toHaveBeenCalledExactlyOnceWith(failure));
    expect(select.textContent).toBe("30 frames per second");
  });
});
