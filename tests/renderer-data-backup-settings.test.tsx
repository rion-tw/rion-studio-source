// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ConfirmationProvider } from "../src/renderer/src/components/ConfirmationDialog";
import SettingsView from "../src/renderer/src/features/settings/SettingsRoute";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import { DEFAULT_GAME_BROWSER_SETTINGS } from "../src/shared/browserFonts";
import { DEFAULT_MACRO_SETTINGS } from "../src/shared/macroSettings";
import type { DataBackup, PortableImportPreview } from "../src/shared/types";

const t: Translator = (key) => en[key] ?? key;
const summary = { create: 0, update: 0, unchanged: 0, skip: 0 };
const startup: DataBackup = {
  appVersion: "9.5.4",
  createdAt: "2026-12-12T14:00:02+00:00",
  id: "backup-1",
  label: "electron-chromium-foundation",
  sizeBytes: 28 * 1024 ** 2
};
const manual: DataBackup = { ...startup, id: "backup-2", label: "manual" };
const preview: PortableImportPreview = {
  appVersion: "9.5.4",
  conflicts: [],
  exportedAt: "2026-12-12T14:00:02+00:00",
  filePath: "backup-1",
  gameCount: 0,
  gameWindowCount: 0,
  importId: "import-1",
  macroCount: 0,
  operations: {
    games: summary,
    roles: { ...summary, create: 1 },
    launchWorkspaces: summary,
    gameWindows: summary,
    macros: summary
  },
  roleCount: 1,
  warnings: [],
  workspaceCount: 0
};

beforeAll(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    close: { configurable: true, value(this: HTMLDialogElement) { this.removeAttribute("open"); } },
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.setAttribute("open", ""); } }
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("data backup settings", () => {
  it("creates a backup and restores a chosen one through the import dialog", async () => {
    const user = userEvent.setup();
    const listDataBackups = vi.fn(async () => [startup]);
    const createDataBackup = vi.fn(async () => [manual, startup]);
    const previewDataBackup = vi.fn(async () => preview);
    window.rionStudio = {
      createDataBackup,
      listDataBackups,
      previewDataBackup
    } as unknown as typeof window.rionStudio;
    const onApplyPortableImport = vi.fn(async () => { throw new Error("stop after the call"); });
    renderSettings(onApplyPortableImport);

    await screen.findByText("A backup is made at every start. 1 are stored (28.0 MB). Older ones are removed automatically.");
    await user.click(screen.getByRole("button", { name: "Back up now" }));
    await screen.findByText(/Backup created\./);
    expect(screen.getByText(/Manual · Version 9\.5\.4 · 28\.0 MB/)).toBeTruthy();

    await user.click(screen.getAllByRole("button", { name: /^Restore backup from/ })[1]!);
    const dialog = await screen.findByRole("dialog", { name: "Restore backup" });
    expect(previewDataBackup).toHaveBeenCalledWith("backup-1");
    expect(dialog.textContent).toContain(en["settings.dataBackupSafetyNotice"]);
    expect(dialog.textContent).not.toContain("backup-1");

    await user.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(onApplyPortableImport).toHaveBeenCalledWith(
      expect.objectContaining({ importId: "import-1" }),
      true
    ));
    // A restore adds its own safety backup even when applying then fails.
    await waitFor(() => expect(listDataBackups).toHaveBeenCalledTimes(2));
  });
});

function renderSettings(
  onApplyPortableImport: React.ComponentProps<typeof SettingsView>["onApplyPortableImport"]
): void {
  render(
    <MemoryRouter initialEntries={["/settings?section=data"]}>
      <ConfirmationProvider>
        <SettingsView
          gameBrowserSettings={DEFAULT_GAME_BROWSER_SETTINGS}
          isUpdateBusy={false}
          language="en"
          macroSettings={DEFAULT_MACRO_SETTINGS}
          onApplyPortableImport={onApplyPortableImport}
          onCheckForUpdates={async () => undefined}
          onDiscardPortableImport={async () => undefined}
          onError={vi.fn()}
          onExportPortableData={async () => null}
          onGameBrowserSettingsChange={async (settings) => settings}
          onInstallDownloadedUpdate={async () => undefined}
          onLanguageChange={() => undefined}
          onLoadSystemFonts={async () => []}
          onMacroSettingsChange={async (settings) => settings}
          onOpenUpdateDownload={async () => undefined}
          onPreviewPortableImport={async () => null}
          onRuntimeWindowPreferencesChange={async (preferences) => preferences}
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
          runtimeWindowPreferences={{
            alwaysHideTabCloseButton: false,
            alwaysOnTop: false,
            alwaysShowToolbarInFullScreen: false,
            restoreGameWindowsOnStartup: true
          }}
          systemFonts={[]}
          t={t}
          themeMode="system"
          updateStatus={null}
          updateVersion="1.0.0"
        />
      </ConfirmationProvider>
    </MemoryRouter>
  );
}
