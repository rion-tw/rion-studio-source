// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { RolePageIssueBanner } from "../src/renderer/src/components/RolePageIssueBanner";
import { TagField, TagFilter } from "../src/renderer/src/components/TagField";
import { MacroRunHistoryDialog } from "../src/renderer/src/features/macros/MacroRunHistoryDialog";
import { MacroShareDialog, MacroShareImportDialog } from "../src/renderer/src/features/macros/MacroShareDialogs";
import { createMacroShareCode } from "../src/renderer/src/features/macros/macroShare";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import type { Macro, MacroRun, MacroRunStatus, Role, RoleStatus } from "../src/shared/types";

const t = ((key: keyof typeof en) => en[key] ?? key) as Translator;

beforeAll(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    close: { configurable: true, value: function close(this: HTMLDialogElement): void { this.removeAttribute("open"); } },
    showModal: { configurable: true, value: function showModal(this: HTMLDialogElement): void { this.setAttribute("open", ""); } }
  });
});
afterAll(() => {
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "rionStudio");
  Reflect.deleteProperty(document, "execCommand");
});

describe("macro share dialogs", () => {
  it("copies the visible code from the user's click", async () => {
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
    render(<MacroShareDialog macro={macro} macros={[macro]} onClose={vi.fn()} t={t} />);
    const code = screen.getByLabelText<HTMLTextAreaElement>(en["macroShare.code"]);
    expect(code.value).toBe(createMacroShareCode(macro, [macro]));
    await userEvent.click(screen.getByRole("button", { name: en["macroShare.copy"] }));
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(screen.getByRole("button", { name: en["macroShare.copied"] })).toBeTruthy();
  });

  it("previews a pasted code before importing and stays open when the import fails", async () => {
    const onImport = vi.fn(async () => false);
    const onClose = vi.fn();
    render(<MacroShareImportDialog isOpen isBusy={false} onClose={onClose} onImport={onImport} t={t} />);
    const input = screen.getByLabelText(en["macroShare.code"]);
    const confirm = screen.getByRole<HTMLButtonElement>("button", { name: en["macroShare.import.confirm"] });
    fireEvent.change(input, { target: { value: "not a code" } });
    expect(screen.getByText(en["macroShare.import.invalid"])).toBeTruthy();
    expect(confirm.disabled).toBe(true);

    fireEvent.change(input, { target: { value: createMacroShareCode(macro, [macro]) } });
    expect(document.querySelector("[data-macro-share-preview]")?.textContent).toContain("Heal");
    await userEvent.click(confirm);
    expect(onImport).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();

    onImport.mockResolvedValue(true);
    await userEvent.click(confirm);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
});

describe("macro run history", () => {
  it("lists outcomes and reads again only when a run starts or ends", async () => {
    const listMacroRuns = vi.fn(async (): Promise<MacroRun[]> => [
      run({ id: "2", outcome: "failed", error: "boom", failedRoleId: "role-1", trial: true }),
      run({ id: "1", outcome: "completed" })
    ]);
    Object.defineProperty(window, "rionStudio", { configurable: true, value: { listMacroRuns } });
    const onError = vi.fn();
    const view = (statuses: MacroRunStatus[]) => (
      <MacroRunHistoryDialog isOpen macroStatuses={statuses} onClose={vi.fn()} onError={onError} roles={[role]} t={t} />
    );
    const { rerender } = render(view([status({ iteration: 1 })]));
    await waitFor(() => expect(document.querySelectorAll("[data-macro-run-outcome]")).toHaveLength(2));
    const failed = document.querySelector("[data-macro-run-outcome='failed']")?.textContent;
    expect(failed).toContain("Main: boom");
    expect(failed).toContain(en["macroRuns.trial"]);

    rerender(view([status({ iteration: 2 })]));
    expect(listMacroRuns).toHaveBeenCalledTimes(1);
    rerender(view([]));
    await waitFor(() => expect(listMacroRuns).toHaveBeenCalledTimes(2));
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports a read failure", async () => {
    const error = new Error("closed");
    Object.defineProperty(window, "rionStudio", {
      configurable: true, value: { listMacroRuns: vi.fn(async () => { throw error; }) }
    });
    const onError = vi.fn();
    render(<MacroRunHistoryDialog isOpen macroStatuses={[]} onClose={vi.fn()} onError={onError} roles={[]} t={t} />);
    await waitFor(() => expect(onError).toHaveBeenCalledWith(error));
  });
});

describe("tags", () => {
  function Harness({ initial }: { initial: string[] }) {
    const [tags, setTags] = useState(initial);
    return (
      <TagField description="" disabled={false} id="tags" suggestions={["Healer", "Tank"]} t={t} tags={tags} onChange={setTags} />
    );
  }
  const chips = () => screen.queryAllByRole("listitem").map((chip) => chip.textContent);

  it("adds, de-duplicates and removes tags from the keyboard", async () => {
    render(<Harness initial={["Healer"]} />);
    const input = screen.getByLabelText(en["tags.label"], { selector: "input" });
    await userEvent.type(input, "Farm{Enter}healer,");
    expect(chips()).toEqual(["Healer", "Farm"]);
    await userEvent.type(input, "{Backspace}");
    expect(chips()).toEqual(["Healer"]);
    await userEvent.click(screen.getByRole("button", { name: en["tags.remove"].replace("{tag}", "Healer") }));
    expect(chips()).toEqual([]);
  });

  it("narrows to one tag and clears it with a second press", async () => {
    const onChange = vi.fn();
    const items = [{ tags: ["Tank"] }, { tags: ["tank", "Farm"] }];
    const { rerender } = render(<TagFilter items={items} t={t} value="" onChange={onChange} />);
    expect(screen.getAllByRole("button")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Tank" }));
    expect(onChange).toHaveBeenLastCalledWith("Tank");
    rerender(<TagFilter items={items} t={t} value="Tank" onChange={onChange} />);
    await userEvent.click(screen.getByRole("button", { name: "Tank", pressed: true }));
    expect(onChange).toHaveBeenLastCalledWith("");
  });
});

describe("role page issues", () => {
  it("lists crashed and hung roles until their status recovers", async () => {
    const onRestart = vi.fn();
    const roles = [role, { ...role, id: "role-2", name: "Alt" }, { ...role, id: "role-3", name: "Fine" }];
    const running = { state: "running", runtimeMode: "embedded" } as const;
    const view = (statuses: RoleStatus[]) => (
      <RolePageIssueBanner busyRoleIds={new Set(["role-2"])} roles={roles} statuses={statuses} t={t} onRestart={onRestart} />
    );
    const { rerender } = render(view([
      { ...running, roleId: "role-1", issueReason: "runtime-crashed" },
      { ...running, roleId: "role-2", pageHealth: "unresponsive" },
      { ...running, roleId: "role-3" }
    ] as RoleStatus[]));
    expect(document.querySelectorAll("[data-role-page-issue]")).toHaveLength(2);
    const [crashed, hung] = screen.getAllByRole<HTMLButtonElement>("button", { name: en["role.restart"] });
    expect(hung.disabled).toBe(true);
    await userEvent.click(crashed);
    expect(onRestart).toHaveBeenCalledWith("role-1");
    rerender(view([{ ...running, roleId: "role-1" }] as RoleStatus[]));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

const macro: Macro = {
  id: "macro-1", enabled: true, name: "Heal", roleIds: ["role-1"],
  shortcutSourceScope: { type: "all_execution_roles" }, repeat: { type: "once" },
  steps: [{ id: "step-1", type: "key", code: "F1" }],
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z"
};

const role: Role = {
  id: "role-1", gameId: "game-1", name: "Main", launchUrl: "https://example.test", notes: "",
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z"
};

function run(overrides: Partial<MacroRun>): MacroRun {
  return {
    id: "1", macroId: "macro-1", macroName: "Heal", roleIds: ["role-1"], iterations: 3,
    startedAt: "2026-01-01T00:00:00.000Z", endedAt: "2026-01-01T00:01:05.000Z",
    outcome: "completed", trial: false, ...overrides
  };
}

function status(overrides: Partial<MacroRunStatus>): MacroRunStatus {
  return {
    macroId: "macro-1", roleId: "role-1", state: "running", iteration: 1,
    startedAt: "2026-01-01T00:00:00.000Z", ...overrides
  } as MacroRunStatus;
}
