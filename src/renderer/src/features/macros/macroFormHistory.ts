import { useCallback, useMemo, useState } from "react";

import type { MacroFormState } from "../../app/types";
import type { MacroStep } from "../../../../shared/types";

const HISTORY_LIMIT = 100;
/** Edits to one field closer together than this undo as a single change. */
const COALESCE_WINDOW_MS = 1_000;

export interface MacroFormHistory {
  future: readonly MacroFormState[];
  lastEdit?: { at: number; key: string };
  past: readonly MacroFormState[];
  present: MacroFormState;
}

export type MacroFormUpdate = MacroFormState | ((current: MacroFormState) => MacroFormState);

export function createMacroFormHistory(present: MacroFormState): MacroFormHistory {
  return { future: [], past: [], present };
}

export function recordMacroFormEdit(
  history: MacroFormHistory,
  update: MacroFormUpdate,
  at: number
): MacroFormHistory {
  const next = typeof update === "function" ? update(history.present) : update;
  if (next === history.present) return history;
  const key = macroFormEditKey(history.present, next);
  const continues = key !== undefined && history.lastEdit?.key === key &&
    at - history.lastEdit.at < COALESCE_WINDOW_MS;
  return {
    future: [],
    lastEdit: key === undefined ? undefined : { at, key },
    past: continues ? history.past : [...history.past, history.present].slice(-HISTORY_LIMIT),
    present: next
  };
}

export function undoMacroFormEdit(history: MacroFormHistory): MacroFormHistory {
  const previous = history.past.at(-1);
  return previous === undefined ? history : {
    future: [history.present, ...history.future],
    past: history.past.slice(0, -1),
    present: previous
  };
}

export function redoMacroFormEdit(history: MacroFormHistory): MacroFormHistory {
  const [next, ...future] = history.future;
  return next === undefined ? history : {
    future,
    past: [...history.past, history.present],
    present: next
  };
}

/** Names the single field an edit touched; structural edits have no key. */
function macroFormEditKey(before: MacroFormState, after: MacroFormState): string | undefined {
  const changed = changedKeys(before, after);
  if (changed.length !== 1) return undefined;
  const [field] = changed;
  if (field !== "steps") return field;
  if (before.steps.length !== after.steps.length) return undefined;
  const edited = after.steps.flatMap((step, index) =>
    step === before.steps[index] ? [] : [[before.steps[index], step] as [MacroStep, MacroStep]]);
  if (edited.length !== 1 || edited[0][0].id !== edited[0][1].id) return undefined;
  return `step:${edited[0][1].id}:${changedKeys(...edited[0]).join(",")}`;
}

function changedKeys(before: object, after: object): string[] {
  const left = before as Record<string, unknown>;
  const right = after as Record<string, unknown>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])]
    .filter((key) => left[key] !== right[key])
    .sort();
}

export function useMacroFormHistory(initialForm: MacroFormState) {
  const [history, setHistory] = useState(() => createMacroFormHistory(initialForm));
  const setForm = useCallback((update: MacroFormUpdate): void => {
    const at = Date.now();
    setHistory((current) => recordMacroFormEdit(current, update, at));
  }, []);
  const undo = useCallback(() => setHistory(undoMacroFormEdit), []);
  const redo = useCallback(() => setHistory(redoMacroFormEdit), []);
  return useMemo(() => ({
    canRedo: history.future.length > 0,
    canUndo: history.past.length > 0,
    form: history.present,
    redo,
    setForm,
    undo
  }), [history, redo, setForm, undo]);
}
