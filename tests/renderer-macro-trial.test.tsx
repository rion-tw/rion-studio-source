// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type JSX, useState } from "react";
import { createMemoryRouter, Route, RouterProvider, Routes } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ConfirmationProvider } from "../src/renderer/src/components/ConfirmationDialog";
import MacroEditorRoute from "../src/renderer/src/features/macros/MacroModal";
import { useMacroWorkflow } from "../src/renderer/src/hooks/useMacroWorkflow";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import type { Macro, MacroRunStatus, Role } from "../src/shared/types";

vi.mock("../src/renderer/src/features/macros/MacroMindMap", () => ({ MacroMindMapPanel: () => null }));

const t: Translator = (key) => en[key] ?? key;
const dates = { createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
const role: Role = { id: "role-1", gameId: "game-1", name: "Main", launchUrl: "https://example.test", notes: "", ...dates };
const macros = ["a", "b"].map((id): Macro => ({
  id, enabled: true, name: `Macro ${id}`, roleIds: [role.id],
  shortcutSourceScope: { type: "all_execution_roles" }, repeat: { type: "once" },
  steps: [{ id: `${id}-step`, type: "delay", ms: 5 }], ...dates
}));
const TRIAL_START = "2026-01-02T00:00:00.000Z";
const failure = en["macroForm.trial.failed"].replace("{message}", "Lost the page");

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { disconnect(): void {} observe(): void {} unobserve(): void {} });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: () => undefined });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "rionStudio");
});
afterAll(() => vi.unstubAllGlobals());

describe("macro trial ownership", () => {
  it("never offers to stop another run of the tried macro", async () => {
    const app = await renderApp("/macros/b/edit");
    app.setStatuses([status({})]);
    await userEvent.click(trialButton("stop")!);
    expect(app.stopMacro).toHaveBeenCalledExactlyOnceWith("b");

    // The user now runs the stored Macro.
    app.setStatuses([status({ startedAt: "2026-01-02T00:05:00.000Z" })]);
    expect(trialButton("stop")).toBeNull();
    await app.open("/macros/new");
    expect(trialButton("stop")).toBeNull();
    expect(trialButton("start")).toBeTruthy();
  });

  it("shows a failed trial only in the editor that started it", async () => {
    const app = await renderApp("/macros/a/edit");
    app.setStatuses([status({ macroId: "a", state: "failed", error: "Lost the page" })]);
    expect(screen.getByText(failure)).toBeTruthy();

    await app.open("/macros/b/edit");
    expect(screen.queryByText(failure)).toBeNull();
  });

  it("does not report a later failed run as a failed trial", async () => {
    const app = await renderApp("/macros/a/edit");
    app.setStatuses([status({
      macroId: "a", state: "failed", error: "Lost the page", startedAt: "2026-01-02T00:05:00.000Z"
    })]);
    expect(screen.queryByText(failure)).toBeNull();
  });
});

function trialButton(kind: "start" | "stop"): HTMLElement | null {
  return document.querySelector(`[data-macro-trial='${kind}']`);
}

function status(overrides: Partial<MacroRunStatus>): MacroRunStatus {
  return { macroId: "b", roleId: role.id, state: "running", startedAt: TRIAL_START, updatedAt: TRIAL_START, ...overrides };
}

// The workflow outlives every editor, as it does in the app.
let setStatuses: (statuses: MacroRunStatus[]) => void;

function App(): JSX.Element {
  const [macroStatuses, updateStatuses] = useState<MacroRunStatus[]>([]);
  setStatuses = updateStatuses;
  const workflow = useMacroWorkflow({
    beginErrorOperation: () => (error) => { throw error; }, macroStatuses, macros, roles: [role], t
  });
  const editor = (
    <MacroEditorRoute games={[]} isSaving={false} macros={macros} roles={[role]} t={t}
      trial={workflow.trial} onSave={workflow.saveMacro} />
  );
  return (
    <Routes>
      <Route path="/macros/new" element={editor} />
      <Route path="/macros/:id/edit" element={editor} />
    </Routes>
  );
}

async function renderApp(path: string) {
  const stopMacro = vi.fn(async () => undefined);
  const tryMacro = vi.fn(async ({ macroId = "draft" }: { macroId?: string }) => [status({ macroId })]);
  Object.defineProperty(window, "rionStudio", { configurable: true, value: { stopMacro, tryMacro } });
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  render(<ConfirmationProvider><RouterProvider router={router} /></ConfirmationProvider>);
  await userEvent.click(trialButton("start")!);
  expect(tryMacro).toHaveBeenCalledOnce();
  return {
    open: (next: string) => act(() => router.navigate(next)),
    setStatuses: (next: MacroRunStatus[]) => act(() => setStatuses(next)),
    stopMacro
  };
}
