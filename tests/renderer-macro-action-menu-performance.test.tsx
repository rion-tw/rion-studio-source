// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import MacrosRoute from "../src/renderer/src/features/macros/MacrosRoute";
import { DEFAULT_MACRO_LIST_SORT } from "../src/renderer/src/features/macros/macroListUtils";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import type { Macro, Role } from "../src/shared/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("macro action menu", () => {
  it("keeps the Studio run button enabled when the optional overlay is unavailable", () => {
    const onStartMacro = vi.fn();
    const onEditMacro = vi.fn();
    render(
      <MacrosRoute
        busyMacroIds={new Set()}
        busyRunKeys={new Set()}
        macroStatuses={[]}
        macroStatusByRun={new Map()}
        macros={[macro]}
        query=""
        roleFilterId=""
        roles={[role]}
        scrollPositionRef={{ current: 0 }}
        sort={DEFAULT_MACRO_LIST_SORT}
        statusByRole={new Map([[
          role.id,
          {
            roleId: role.id,
            state: "running",
            runtimeMode: "embedded",
            automationState: "ready",
            overlayState: "unavailable"
          }
        ]])}
        t={t}
        onCopyMacro={vi.fn()}
        onDeleteMacro={vi.fn()}
        onDeleteMacros={vi.fn().mockResolvedValue(false)}
        onEditMacro={onEditMacro}
        onNewMacro={vi.fn()}
        onQueryChange={vi.fn()}
        onRoleFilterChange={vi.fn()}
        onSortChange={vi.fn()}
        onStartMacro={onStartMacro}
        onStopMacro={vi.fn()}
      />
    );

    const run = screen.getByRole("button", { name: "Start" });
    expect(run.hasAttribute("disabled")).toBe(false);
    fireEvent.click(run);
    expect(onStartMacro).toHaveBeenCalledWith(macro.id);

    const row = screen.getByText(macro.name).closest("[data-selection-id]");
    if (!row) throw new Error("Expected macro row.");
    expect(fireEvent.contextMenu(row, { clientX: 240, clientY: 160 })).toBe(false);
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(onEditMacro).toHaveBeenCalledWith(macro);
  });

  it("opens the row menu from the keyboard and returns focus to its button", async () => {
    const user = userEvent.setup();
    const onEditMacro = vi.fn();
    render(
      <MacrosRoute
        busyMacroIds={new Set()}
        busyRunKeys={new Set()}
        macroStatuses={[]}
        macroStatusByRun={new Map()}
        macros={[macro]}
        query=""
        roleFilterId=""
        roles={[role]}
        scrollPositionRef={{ current: 0 }}
        sort={DEFAULT_MACRO_LIST_SORT}
        statusByRole={new Map([[role.id, { roleId: role.id, state: "running" }]])}
        t={t}
        onCopyMacro={vi.fn()}
        onDeleteMacro={vi.fn()}
        onDeleteMacros={vi.fn().mockResolvedValue(false)}
        onEditMacro={onEditMacro}
        onNewMacro={vi.fn()}
        onQueryChange={vi.fn()}
        onRoleFilterChange={vi.fn()}
        onSortChange={vi.fn()}
        onStartMacro={vi.fn()}
        onStopMacro={vi.fn()}
      />
    );
    const trigger = screen.getByRole("button", { name: "Macro actions" });

    trigger.focus();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Edit" }));
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Duplicate" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    await user.keyboard("{Enter}{Enter}");
    expect(onEditMacro).toHaveBeenCalledExactlyOnceWith(macro);
  });
});

const t: Translator = (key) => en[key];

const role: Role = {
  id: "role-1",
  gameId: "game-1",
  name: "Main role",
  launchUrl: "https://example.test/play",
  notes: "",
  createdAt: "2026-07-15T00:00:00.000Z",
  updatedAt: "2026-07-15T00:00:00.000Z"
};

const macro: Macro = {
  id: "macro-1",
  enabled: true,
  name: "Auto heal",
  roleIds: [role.id],
  shortcutSourceScope: { type: "all_execution_roles" as const },
  repeat: { type: "once" },
  steps: [{ id: "step-1", type: "key", code: "F2" }],
  createdAt: "2026-07-15T00:00:00.000Z",
  updatedAt: "2026-07-15T00:00:00.000Z"
};
