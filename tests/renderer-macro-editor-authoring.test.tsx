// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useReducer } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ConfirmationProvider } from "../src/renderer/src/components/ConfirmationDialog";
import type { MacroFormState } from "../src/renderer/src/app/types";
import MacroEditorRoute, { type MacroEditorTrial } from "../src/renderer/src/features/macros/MacroModal";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import { formatMacroCoordinateClipboard } from "../src/shared/macroCoordinates";
import type { Macro } from "../src/shared/types";

vi.mock("../src/renderer/src/features/macros/MacroMindMap", () => ({ MacroMindMapPanel: () => null }));

const t = ((key: keyof typeof en) => en[key] ?? key) as Translator;

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { disconnect(): void {} observe(): void {} unobserve(): void {} });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: () => undefined });
});
afterEach(cleanup);
afterAll(() => vi.unstubAllGlobals());

describe("macro editor authoring tools", () => {
  it("undoes and redoes edits from the buttons and the keyboard", async () => {
    const { form } = renderEditor({ steps: [scroll] });
    const name = screen.getByLabelText<HTMLInputElement>(new RegExp(`^${en["macroForm.name"]}`));
    fireEvent.change(name, { target: { value: "Renamed" } });
    const undo = screen.getByRole<HTMLButtonElement>("button", { name: en["macroForm.undo"] });
    await userEvent.click(undo);
    expect(name.value).toBe("Auto heal");
    expect(undo.disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: en["macroForm.redo"] }));
    expect(name.value).toBe("Renamed");
    fireEvent.keyDown(form(), { key: "z", ctrlKey: true });
    expect(name.value).toBe("Auto heal");
  });

  it("switches a step off and saves it with the rest of its settings", async () => {
    const { onSave } = renderEditor({ steps: [scroll, { id: "step-2", type: "delay", ms: 5 }] });
    await userEvent.click(screen.getAllByRole("button", { name: en["macroForm.disableStep"] })[0]);
    await save();
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].steps[0]).toEqual({ ...scroll, disabled: true });
  });

  it("limits a loop by rounds", async () => {
    const { onSave } = renderEditor({ repeat: { type: "loop", intervalMs: 1000 }, steps: [scroll] });
    await userEvent.click(screen.getByRole("switch", { name: en["macroForm.loopLimitIterations"] }));
    fireEvent.change(screen.getByLabelText(en["macroForm.loopLimitIterationsValue"]), { target: { value: "25" } });
    await save();
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].repeat).toMatchObject({ type: "loop", intervalMs: 1000, maxIterations: 25 });
  });

  describe("drag step", () => {
    const drag = {
      id: "step-1", type: "drag", anchor: "center", unit: "reference-px",
      xReferencePx: 0, yReferencePx: 0, toX: 10, toY: 20, durationMs: 300
    } as const;
    const field = (key: "clickXOffset" | "clickYOffset" | "dragToX" | "dragToY") =>
      screen.getByRole<HTMLInputElement>("spinbutton", { name: en[`macroForm.${key}`] });
    const values = () => [
      [field("clickXOffset").value, field("clickYOffset").value], [field("dragToX").value, field("dragToY").value]
    ];
    const paste = (target: HTMLInputElement, xPx: number, yPx: number) => fireEvent.paste(target, {
      clipboardData: { getData: () => formatMacroCoordinateClipboard({
        appliedPageZoom: 1, referenceViewportWidthPx: 1600, referenceViewportHeightPx: 900,
        viewportWidthPx: 1600, viewportHeightPx: 900, xPx, yPx, xReferencePx: xPx, yReferencePx: yPx,
        xPercent: xPx / 16, yPercent: yPx / 9
      }) }
    });
    const chooseAnchor = async (name: "center" | "topLeft") => {
      await userEvent.click(screen.getByRole("combobox", { name: en["macroForm.clickAnchor"] }));
      await userEvent.click(screen.getByRole("option", { name: en[`macroForm.clickAnchor.${name}`] }));
    };

    it("keeps a pasted end in place when the start is pasted or the anchor changes", async () => {
      renderEditor({ steps: [drag] });
      paste(field("dragToX"), 800, 600);
      expect(values()).toEqual([["0", "0"], ["0", "150"]]);
      paste(field("clickXOffset"), 50, 50);
      expect(values()).toEqual([["50", "50"], ["800", "600"]]);
      await chooseAnchor("center");
      expect(values()).toEqual([["-750", "-400"], ["0", "150"]]);
    });

    it("keeps a typed end in place when the start is pasted", () => {
      renderEditor({ steps: [drag] });
      paste(field("clickXOffset"), 50, 50);
      expect(values()).toEqual([["50", "50"], ["810", "470"]]);
    });

    it("keeps both points in place when only the end was pasted", async () => {
      renderEditor({ steps: [drag] });
      paste(field("dragToY"), 800, 600);
      await chooseAnchor("topLeft");
      expect(values()).toEqual([["800", "450"], ["800", "600"]]);
    });

    it("keeps the numbers of a step without a pasted point", async () => {
      renderEditor({ steps: [drag] });
      paste(field("clickXOffset"), 50, 50);
      fireEvent.change(field("clickXOffset"), { target: { value: "60" } });
      await chooseAnchor("center");
      expect(values()).toEqual([["60", "50"], ["810", "470"]]);
    });
  });

  it("tries the unsaved steps and stops the running trial", async () => {
    const run = { macroId: "macro-1", startedAt: "2026-07-15T00:00:00.000Z" };
    const trial = { isRunning: false, isStarting: false, onStart: vi.fn(async () => run), onStop: vi.fn(async () => undefined) };
    const { rerender } = renderEditor({ steps: [scroll] }, trial);
    fireEvent.change(screen.getByLabelText(new RegExp(`^${en["macroForm.name"]}`)), { target: { value: "Draft" } });
    await userEvent.click(document.querySelector<HTMLButtonElement>("[data-macro-trial='start']")!);
    expect(trial.onStart).toHaveBeenCalledWith(expect.objectContaining({ name: "Draft", steps: [scroll] }));
    rerender({ ...trial, isRunning: true });
    await userEvent.click(document.querySelector<HTMLButtonElement>("[data-macro-trial='stop']")!);
    expect(trial.onStop).toHaveBeenCalledOnce();
  });
});

const scroll = { id: "step-1", type: "scroll", xPercent: 50, yPercent: 50, deltaX: 0, deltaY: 120 } as const;

async function save(): Promise<void> {
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
}

interface TrialStub extends Pick<MacroEditorTrial, "isStarting" | "onStart" | "onStop"> {
  isRunning: boolean;
}

function renderEditor(overrides: Partial<Macro>, trial?: TrialStub) {
  const onSave = vi.fn(async (_form: MacroFormState): Promise<Macro | undefined> => undefined);
  const selected: Macro = {
    id: "macro-1", enabled: true, name: "Auto heal", roleIds: ["role-1"],
    shortcutSourceScope: { type: "all_execution_roles" }, repeat: { type: "once" }, steps: [],
    createdAt: "2026-07-15T00:00:00.000Z", updatedAt: "2026-07-15T00:00:00.000Z", ...overrides
  };
  const dates = { createdAt: selected.createdAt, updatedAt: selected.updatedAt };
  let current = trial;
  let refresh = (): void => undefined;
  const Editor = () => {
    refresh = useReducer((count: number) => count + 1, 0)[1];
    return <MacroEditorRoute
      games={[{ id: "game-1", source: "custom", name: "Game", defaultLaunchUrl: "https://example.test", ...dates }]}
      isSaving={false}
      macros={[selected]}
      roles={[{ id: "role-1", gameId: "game-1", name: "Main", launchUrl: "https://example.test", notes: "", ...dates }]}
      t={t}
      trial={current ? { ...current, getError: () => undefined, isRunning: () => current!.isRunning } : undefined}
      onSave={onSave}
    />;
  };
  const router = createMemoryRouter(
    [{ path: "/macros/:id/edit", element: <Editor /> }, { path: "/macros", element: <div /> }],
    { initialEntries: ["/macros/macro-1/edit"] }
  );
  const view = render(<ConfirmationProvider><RouterProvider router={router} /></ConfirmationProvider>);
  return {
    form: () => view.container.querySelector("form")!,
    onSave,
    rerender: (next: TrialStub) => {
      current = next;
      act(() => refresh());
    }
  };
}

