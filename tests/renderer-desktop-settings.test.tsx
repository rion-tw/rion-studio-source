// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DesktopSettingsSection } from "../src/renderer/src/features/settings/DesktopSettingsSection";
import { createTranslator } from "../src/renderer/src/i18n";
import type { DesktopCompanionStatus } from "../src/shared/desktopCompanion";
import type { DesktopPreferencesRecord } from "../src/shared/generated";

const t = createTranslator("en");
let status: DesktopCompanionStatus;
const api = {
  getDesktopCompanionStatus: vi.fn(async () => status),
  updateDesktopPreferences: vi.fn(async (preferences: DesktopPreferencesRecord) => {
    status = {
      ...status,
      preferences,
      windowToggleShortcutActive: preferences.windowToggleShortcut !== undefined
    };
    return status;
  }),
  setOpenAtLogin: vi.fn(async (enabled: boolean) => {
    status = { ...status, loginItem: enabled ? "requires-approval" : "off" };
    return status;
  }),
  sendTestNotification: vi.fn(async () => undefined),
  openScreenshotFolder: vi.fn(async () => undefined)
};

beforeEach(() => {
  document.documentElement.dataset.platform = "mac";
  status = {
    preferences: { systemNotifications: false, autoUpdateExtensions: true },
    windowToggleShortcutActive: false,
    loginItem: "off"
  };
  Object.assign(window, { rionStudio: api });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  delete document.documentElement.dataset.platform;
});

function isDisabled(name: string): boolean {
  return (screen.getByRole("switch", { name }) as HTMLButtonElement).disabled;
}

async function renderSection(onError = vi.fn()) {
  render(<DesktopSettingsSection t={t} onError={onError} />);
  await waitFor(() => expect(isDisabled("System notifications")).toBe(false));
  return onError;
}

describe("desktop settings", () => {
  it("turns notifications on and sends a test", async () => {
    await renderSection();
    expect(screen.queryByRole("button", { name: "Send test" })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "System notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Send test" }));
    await screen.findByText(/^Test sent\./);
    expect(api.updateDesktopPreferences).toHaveBeenCalledExactlyOnceWith({
      systemNotifications: true, autoUpdateExtensions: true
    });
    expect(api.sendTestNotification).toHaveBeenCalledOnce();
  });

  it("adds and removes websites for the start page", async () => {
    await renderSection();
    const name = screen.getByRole("textbox", { name: "Name" });
    const address = screen.getByRole("textbox", { name: "Address" });
    const add = async (nameText: string, addressText: string) => {
      fireEvent.change(name, { target: { value: nameText } });
      fireEvent.change(address, { target: { value: addressText } });
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add" })); });
    };
    for (const [nameText, addressText] of [["Guide", "best boss guide"], ["Guide", "guide"], ["", "guide.example"], ["Guide", "ftp://guide.example"]]) {
      await add(nameText!, addressText!);
      expect(screen.getByRole("alert").textContent).toBe("Enter a name and an HTTP or HTTPS address.");
    }
    expect(api.updateDesktopPreferences).not.toHaveBeenCalled();
    await add(" Guide ", "guide.example/boss");
    expect(status.preferences.webShortcuts).toEqual([{ name: "Guide", url: "https://guide.example/boss" }]);
    expect((name as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
    await add("Again", "https://guide.example/boss");
    expect(screen.getByRole("alert").textContent).toBe("This website is already on the start page.");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove Guide" })); });
    expect(status.preferences.webShortcuts).toEqual([]);
  });

  it("records, shows and clears the window shortcut", async () => {
    await renderSection();
    const recorder = screen.getByRole("button", { name: "Record show or hide shortcut" });
    fireEvent.click(recorder);
    expect(recorder.textContent).toBe("Press keys…");
    fireEvent.keyDown(recorder, { key: "c", code: "KeyC", metaKey: true });
    expect(api.updateDesktopPreferences).not.toHaveBeenCalled();
    fireEvent.keyDown(recorder, { key: "h", code: "KeyH", metaKey: true, altKey: true });
    await waitFor(() => expect(recorder.textContent).toBe("⌘⌥H"));
    fireEvent.click(screen.getByRole("button", { name: "Clear show or hide shortcut" }));
    await waitFor(() => expect(recorder.textContent).toBe("Not set"));
    expect(api.updateDesktopPreferences.mock.calls.map(([preferences]) => preferences.windowToggleShortcut))
      .toEqual(["Command+Alt+H", undefined]);
  });

  it("cancels recording with Escape and reports a refused chord", async () => {
    const onError = await renderSection();
    const recorder = screen.getByRole("button", { name: "Record show or hide shortcut" });
    fireEvent.click(recorder);
    fireEvent.keyDown(recorder, { key: "Escape", code: "Escape" });
    expect(recorder.textContent).toBe("Not set");
    const refusal = new Error("taken");
    api.updateDesktopPreferences.mockRejectedValueOnce(refusal);
    fireEvent.click(recorder);
    await act(async () => {
      fireEvent.keyDown(recorder, { key: "h", code: "KeyH", ctrlKey: true, altKey: true });
    });
    expect(onError).toHaveBeenCalledExactlyOnceWith(refusal);
    expect(recorder.textContent).toBe("Not set");
  });

  it("explains a saved shortcut that another app holds", async () => {
    status = { ...status, preferences: { ...status.preferences, windowToggleShortcut: "Command+Alt+H" } };
    await renderSection();
    screen.getByText(/Another app is using this shortcut/);
  });

  it("follows the login item state of the operating system", async () => {
    await renderSection();
    fireEvent.click(screen.getByRole("switch", { name: "Open at login" }));
    await screen.findByText(/Waiting for your approval/);
    expect(screen.getByRole("switch", { name: "Open at login" }).getAttribute("aria-checked")).toBe("true");
    cleanup();
    status = { ...status, loginItem: "unavailable" };
    await renderSection();
    expect(isDisabled("Open at login")).toBe(true);
  });

  it("opens the screenshot folder", async () => {
    await renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Open folder" }));
    await waitFor(() => expect(api.openScreenshotFolder).toHaveBeenCalledOnce());
  });
});
