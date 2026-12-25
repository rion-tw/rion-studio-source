// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";

import { ConfirmationProvider } from "../src/renderer/src/components/ConfirmationDialog";
import SettingsView from "../src/renderer/src/features/settings/SettingsRoute";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import { DEFAULT_GAME_BROWSER_SETTINGS } from "../src/shared/browserFonts";
import { DEFAULT_MACRO_SETTINGS } from "../src/shared/macroSettings";
import type { RuntimeWindowPreferences } from "../src/shared/types";

const t: Translator = (key) => en[key] ?? key;
const preferences: RuntimeWindowPreferences = {
  alwaysHideTabCloseButton: false,
  alwaysOnTop: false,
  alwaysShowToolbarInFullScreen: false,
  restoreGameWindowsOnStartup: true
};

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class ResizeObserver {
    disconnect(): void {}
    observe(): void {}
    unobserve(): void {}
  });
  Object.defineProperties(HTMLDialogElement.prototype, {
    close: { configurable: true, value(this: HTMLDialogElement) { this.removeAttribute("open"); } },
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.setAttribute("open", ""); } }
  });
});

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.platform;
  vi.restoreAllMocks();
});

afterAll(() => vi.unstubAllGlobals());

describe("shared Web session settings", () => {
  it("clears the session every workspace Website shares only after confirmation", async () => {
    const user = userEvent.setup();
    const clearGlobalWebProfile = vi.fn(() => Promise.resolve());
    Object.defineProperty(window, "rionStudio", {
      configurable: true,
      value: { clearGlobalWebProfile, listDataBackups: () => Promise.resolve([]) }
    });
    renderSettings();

    await user.click(screen.getByRole("button", { name: "Clear Web session" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Roles keep their own sign-ins and data.");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(clearGlobalWebProfile).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Clear Web session" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Clear data" }));
    await waitFor(() => expect(clearGlobalWebProfile).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("The shared Web session was cleared.")).toBeTruthy();
  });
});

function renderSettings(): void {
  document.documentElement.dataset.platform = "windows";
  render(
    <MemoryRouter initialEntries={["/settings?section=data"]}>
      <ConfirmationProvider>
        <SettingsView
          gameBrowserSettings={DEFAULT_GAME_BROWSER_SETTINGS}
          isUpdateBusy={false}
          language="en"
          macroSettings={DEFAULT_MACRO_SETTINGS}
          onApplyPortableImport={async () => { throw new Error("not used"); }}
          onCheckForUpdates={async () => undefined}
          onDiscardPortableImport={async () => undefined}
          onError={vi.fn()}
          onExportPortableData={async () => null}
          onGameBrowserSettingsChange={async (settings) => settings}
          onGameBrowserSettingsPatch={async () => DEFAULT_GAME_BROWSER_SETTINGS}
          onInstallDownloadedUpdate={async () => undefined}
          onLanguageChange={() => undefined}
          onLoadSystemFonts={async () => []}
          onMacroSettingsChange={async (settings) => settings}
          onOpenUpdateDownload={async () => undefined}
          onPreviewPortableImport={async () => null}
          onRuntimeWindowPreferencesChange={async () => preferences}
          onSetAutoUpdateEnabled={async () => undefined}
          onThemeModeChange={() => undefined}
          portableDataCounts={{
            gameCount: 0,
            gameWindowCount: 0,
            macroCount: 0,
            roleCount: 0,
            workspaceCount: 0
          }}
          resolvedTheme="light"
          runtimeWindowPreferences={preferences}
          systemFonts={[]}
          t={t}
          themeMode="system"
          updateStatus={null}
          updateVersion=""
        />
      </ConfirmationProvider>
    </MemoryRouter>
  );
}
