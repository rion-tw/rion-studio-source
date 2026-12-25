// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { PortableImportDialog } from "../src/renderer/src/features/settings/PortableSettingsDialogs";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import type { PortableImportPreview } from "../src/shared/types";

const t: Translator = (key) => en[key] ?? key;
const summary = { create: 1, update: 0, unchanged: 0, skip: 0 };

beforeAll(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    close: { configurable: true, value(this: HTMLDialogElement) { this.removeAttribute("open"); } },
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.setAttribute("open", ""); } }
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PortableImportDialog warnings", () => {
  it("lists repeated warnings for same-named tabs without colliding React keys", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const preview: PortableImportPreview = {
      importId: "import-1",
      filePath: "/tmp/rion.json",
      exportedAt: "2026-01-01T00:00:00.000Z",
      appVersion: "1.0.0",
      gameCount: 0,
      roleCount: 0,
      workspaceCount: 0,
      gameWindowCount: 2,
      macroCount: 0,
      operations: {
        games: summary, roles: summary, launchWorkspaces: summary, gameWindows: summary, macros: summary
      },
      conflicts: [],
      warnings: [
        { code: "GAME_WINDOW_TAB_DEPENDENCY_MISSING", itemName: "Main" },
        { code: "GAME_WINDOW_TAB_DEPENDENCY_MISSING", itemName: "Main" }
      ]
    };

    render(
      <PortableImportDialog
        isBusy={false}
        preview={preview}
        resolutions={[]}
        selection={{
          games: false, roles: false, launchWorkspaces: false, gameWindows: true, macros: false, preferences: false
        }}
        t={t}
        onCancel={vi.fn()}
        onChange={vi.fn()}
        onConfirm={vi.fn()}
        onResolutionsChange={vi.fn()}
      />
    );

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(consoleError.mock.calls.some((call) => String(call[0]).includes("same key"))).toBe(false);
  });
});
