import { describe, expect, it } from "vitest";

import type { MacroFormState } from "../src/renderer/src/app/types";
import {
  createMacroFormHistory,
  recordMacroFormEdit,
  redoMacroFormEdit,
  undoMacroFormEdit
} from "../src/renderer/src/features/macros/macroFormHistory";
import {
  createMacroShareCode,
  parseMacroShareCode,
  sharedMacroCreateInput
} from "../src/renderer/src/features/macros/macroShare";
import {
  convertPastedDragEnd,
  writeMacroStepPosition
} from "../src/renderer/src/features/macros/macroStepPosition";
import { findMacroStepError } from "../src/renderer/src/features/macros/macroStepValidation";
import { applyMacroTemplate, MACRO_TEMPLATES } from "../src/renderer/src/features/macros/macroTemplates";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import ja from "../src/renderer/src/i18n/ja.json";
import zhCN from "../src/renderer/src/i18n/zh-CN.json";
import zhTW from "../src/renderer/src/i18n/zh-TW.json";
import { formatMacroCoordinateClipboard } from "../src/shared/macroCoordinates";
import { MACRO_DRAG_DURATION_MAX_MS } from "../src/shared/macroSettings";
import type { Macro, MacroStep } from "../src/shared/types";

const t = ((key: string) => key) as Translator;

describe("macro form history", () => {
  it("undoes and redoes one edit at a time and drops the redo branch on a new edit", () => {
    let history = createMacroFormHistory(form());
    history = recordMacroFormEdit(history, (current) => ({ ...current, name: "One" }), 0);
    history = recordMacroFormEdit(history, (current) => ({
      ...current, steps: [...current.steps, { id: "step-2", type: "delay", ms: 5 }]
    }), 10);
    history = undoMacroFormEdit(history);
    expect(history.present).toMatchObject({ name: "One", steps: [{ id: "step-1" }] });
    expect(redoMacroFormEdit(history).present.steps).toHaveLength(2);

    history = recordMacroFormEdit(history, (current) => ({ ...current, enabled: false }), 20);
    expect(redoMacroFormEdit(history)).toBe(history);
    expect(undoMacroFormEdit(undoMacroFormEdit(history)).present).toEqual(form());
  });

  it("groups quick typing in one field but never two fields or a pause", () => {
    let history = createMacroFormHistory(form());
    for (const [index, name] of ["A", "AB", "ABC"].entries()) {
      history = recordMacroFormEdit(history, (current) => ({ ...current, name }), index * 100);
    }
    expect(history.past).toHaveLength(1);
    history = recordMacroFormEdit(history, (current) => ({ ...current, name: "ABCD" }), 5_000);
    history = recordMacroFormEdit(history, (current) => ({ ...current, enabled: false }), 5_010);
    expect(history.past).toHaveLength(3);
  });

  it("ignores an update that changes nothing", () => {
    const history = createMacroFormHistory(form());
    expect(recordMacroFormEdit(history, (current) => current, 0)).toBe(history);
  });
});

describe("macro templates", () => {
  it("fill steps and repeat only, with fresh step ids", () => {
    const base = { ...form(), name: "Mine", roleIds: ["role-1"] };
    for (const template of MACRO_TEMPLATES) {
      const applied = applyMacroTemplate(base, template);
      expect(applied).toMatchObject({ name: "Mine", roleIds: ["role-1"], repeat: template.repeat });
      expect(new Set(applied.steps.map((step) => step.id)).size).toBe(template.steps.length);
      expect(findMacroStepError(applied.steps, t)).toBeUndefined();
    }
  });
});

describe("macro share codes", () => {
  const child = macro({
    id: "child", name: "子巨集", steps: [{ id: "c", type: "delay", ms: 10 }]
  });
  const parent = macro({
    id: "parent", name: "Parent", tags: ["戰鬥"], roleIds: ["private-role"],
    trigger: { code: "F6", ctrl: false, alt: false, shift: false, meta: false },
    steps: [{ id: "p", type: "macro", macroId: "child", mode: "wait" } as MacroStep]
  });

  it("round-trips called macros without roles, shortcuts or ids", () => {
    const code = createMacroShareCode(parent, [parent, child]);
    const bundle = parseMacroShareCode(`  ${code.slice(0, 20)}\n${code.slice(20)} `);
    expect(bundle?.macros.map((entry) => entry.name)).toEqual(["子巨集", "Parent"]);
    const text = JSON.stringify(bundle);
    for (const secret of ["private-role", "F6", '"parent"', '"child"']) expect(text).not.toContain(secret);

    expect(sharedMacroCreateInput(bundle!.macros[1], {
      ids: ["new-child"], name: "Parent (2)", roleIds: ["role-9"]
    })).toMatchObject({
      name: "Parent (2)", roleIds: ["role-9"], tags: ["戰鬥"], trigger: null,
      steps: [{ type: "macro", macroId: "new-child" }]
    });
  });

  it("keeps source-role macros free of assigned roles", () => {
    const bundle = parseMacroShareCode(createMacroShareCode(
      macro({ executionMode: "source_role", roleIds: [] }), []
    ));
    expect(sharedMacroCreateInput(bundle!.macros[0], { ids: [], name: "S", roleIds: ["role-9"] }))
      .toMatchObject({ executionMode: "source_role", roleIds: [], shortcutSourceScope: { type: "all_roles" } });
  });

  it("does not loop on macros that call each other", () => {
    const a = macro({ id: "a", steps: [{ id: "1", type: "macro", macroId: "b", mode: "wait" } as MacroStep] });
    const b = macro({ id: "b", steps: [
      { id: "2", type: "macro", macroId: "a", mode: "wait" } as MacroStep,
      { id: "3", type: "delay", ms: 1 }
    ] });
    expect(parseMacroShareCode(createMacroShareCode(a, [a, b]))?.macros).toHaveLength(2);
  });

  it.each([
    ["other text", "hello"],
    ["damaged data", "RIONMACRO1:%%%"],
    ["no macros", encode({ macros: [] })],
    ["an unknown step", encode({ macros: [{ name: "x", repeat: { type: "once" }, steps: [{ type: "shell" }] }] })],
    ["a call to itself", encode({ macros: [{ name: "x", repeat: { type: "once" }, steps: [{ type: "macro", macroId: "0" }] }] })]
  ])("rejects %s", (_label, code) => {
    expect(parseMacroShareCode(code)).toBeUndefined();
  });

  const point = { xPercent: 1, yPercent: 2 };
  it.each<[string, object, object]>([
    ["key modifiers", { type: "key", code: "KeyA", modifiers: ["ctrl"] }, { modifiers: {} }],
    ["key modifier names", { type: "key", code: "KeyA", modifiers: ["ctrl"] }, { modifiers: [{}] }],
    ["a hold time", { type: "key", code: "KeyA", action: "hold_for_duration", durationMs: 5 }, { durationMs: {} }],
    ["a click position", { type: "click", ...point }, { xPercent: { toString: 1 } }],
    ["a click pixel position", { type: "click", unit: "px", xPx: 1, yPx: 2 }, { yPx: "2" }],
    ["a scroll distance", { type: "scroll", ...point, deltaX: 0, deltaY: 1 }, { deltaY: null }],
    ["a drag end", { type: "drag", ...point, toX: 3, toY: 4, durationMs: 300 }, { toX: [] }],
    ["a drag start", { type: "drag", ...point, toX: 3, toY: 4, durationMs: 300 }, { yPercent: {} }],
    ["a delay", { type: "delay", ms: 5 }, { ms: { toString: 1 } }]
  ])("rejects a wrong type for %s", (_label, step, wrong) => {
    const parse = (entry: object) => parseMacroShareCode(
      encode({ macros: [{ name: "x", repeat: { type: "once" }, steps: [entry] }] })
    );
    expect(parse(step)?.macros[0].steps).toEqual([step]);
    expect(parse({ ...step, ...wrong })).toBeUndefined();
  });

  it.each(["intervalMs", "maxIterations", "maxDurationMs"])("rejects a wrong type for the loop's %s", (field) => {
    const parse = (repeat: object) => parseMacroShareCode(
      encode({ macros: [{ name: "x", repeat, steps: [{ type: "delay", ms: 5 }] }] })
    );
    const loop = { type: "loop", intervalMs: 1, maxIterations: 2, maxDurationMs: 3 };
    expect(parse(loop)?.macros[0].repeat).toEqual(loop);
    expect(parse({ ...loop, [field]: {} })).toBeUndefined();
  });
});

describe("macro step validation", () => {
  const scroll: MacroStep = { id: "s", type: "scroll", xPercent: 50, yPercent: 50, deltaX: 0, deltaY: 120 };
  const drag: MacroStep = {
    id: "d", type: "drag", button: "left", xPercent: 10, yPercent: 10, toX: 90, toY: 90, durationMs: 300
  };

  it("accepts valid scroll and drag steps", () => {
    expect(findMacroStepError([scroll, drag], t)).toBeUndefined();
  });

  it.each<[string, MacroStep[], string]>([
    ["all steps off", [{ ...scroll, disabled: true }], "macroForm.saveHint.allStepsDisabled"],
    ["no scroll distance", [{ ...scroll, deltaY: 0 }], "macroForm.saveHint.invalidScroll"],
    ["fractional scroll", [{ ...scroll, deltaY: 1.5 }], "macroForm.saveHint.invalidScroll"],
    ["a drag without time", [{ ...drag, durationMs: 0 }], "macroForm.saveHint.invalidDrag"],
    ["a drag end outside the page", [{ ...drag, toX: 101 }], "macroForm.saveHint.invalidClickOffset"],
    ["a disabled but invalid step", [scroll, { ...drag, toX: 101, disabled: true }], "macroForm.saveHint.invalidClickOffset"]
  ])("reports %s", (_label, steps, expected) => {
    expect(findMacroStepError(steps, t)).toBe(expected);
  });

  it.each(Object.entries({ en, ja, zhCN, zhTW }))("names the longest allowed drag in %s", (_language, messages) => {
    const tooLong = { ...drag, durationMs: MACRO_DRAG_DURATION_MAX_MS + 1 };
    expect(findMacroStepError([{ ...drag, durationMs: MACRO_DRAG_DURATION_MAX_MS }], t)).toBeUndefined();
    expect(findMacroStepError([tooLong], (key) => messages[key]))
      .toContain(MACRO_DRAG_DURATION_MAX_MS.toLocaleString("en-US"));
  });

  it("rewrites only the position of a step", () => {
    expect(writeMacroStepPosition(drag, { anchor: "center", unit: "px", x: 4, y: 5 })).toEqual({
      id: "d", type: "drag", button: "left", toX: 90, toY: 90, durationMs: 300,
      anchor: "center", unit: "px", xPx: 4, yPx: 5
    });
  });

  it("converts a pasted drag end to the unit and anchor of its start", () => {
    const text = formatMacroCoordinateClipboard({ anchor: "top-left", xPercent: 25, xPx: 50, yPercent: 40, yPx: 40 });
    expect(convertPastedDragEnd(text, { anchor: "top-left", unit: "percent" })).toEqual({ x: 25, y: 40 });
    expect(convertPastedDragEnd(text, { anchor: "top-left", unit: "px" })).toEqual({ x: 50, y: 40 });
    expect(convertPastedDragEnd("nothing", { anchor: "top-left", unit: "percent" })).toBeUndefined();
  });
});

function encode(document: unknown): string {
  return `RIONMACRO1:${Buffer.from(JSON.stringify(document)).toString("base64url")}`;
}

function form(): MacroFormState {
  return {
    enabled: true, name: "", roleIds: [], repeat: { type: "once" },
    shortcutSourceScope: { type: "all_execution_roles" },
    steps: [{ id: "step-1", type: "key", code: "F1" }], tags: []
  };
}

function macro(overrides: Partial<Macro> = {}): Macro {
  return {
    id: "macro-1", enabled: true, name: "Macro", roleIds: ["role-1"],
    shortcutSourceScope: { type: "all_execution_roles" }, repeat: { type: "once" },
    steps: [{ id: "step-1", type: "key", code: "F1" }],
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", ...overrides
  };
}
