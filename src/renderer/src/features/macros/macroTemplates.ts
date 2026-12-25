import type { TranslationKey } from "../../i18n";
import type { MacroFormState } from "../../app/types";
import type { MacroRepeat, MacroStep } from "../../../../shared/types";
import { createClientId } from "./macroUtils";

type TemplateStep = MacroStep extends infer Step
  ? Step extends MacroStep ? Omit<Step, "id"> : never
  : never;

interface MacroTemplate {
  id: string;
  nameKey: TranslationKey;
  descriptionKey: TranslationKey;
  repeat: MacroRepeat;
  steps: readonly TemplateStep[];
}

function tap(code: string): TemplateStep {
  return { type: "key", code, action: "tap" };
}

export const MACRO_TEMPLATES: readonly MacroTemplate[] = [
  {
    id: "repeat-key",
    nameKey: "macroTemplate.repeatKey.name",
    descriptionKey: "macroTemplate.repeatKey.description",
    repeat: { type: "loop", intervalMs: 1_000 },
    steps: [tap("Digit1")]
  },
  {
    id: "skill-sequence",
    nameKey: "macroTemplate.skillSequence.name",
    descriptionKey: "macroTemplate.skillSequence.description",
    repeat: { type: "once" },
    steps: [
      tap("Digit1"),
      { type: "delay", ms: 1_000 },
      tap("Digit2"),
      { type: "delay", ms: 1_000 },
      tap("Digit3")
    ]
  },
  {
    id: "timed-buff",
    nameKey: "macroTemplate.timedBuff.name",
    descriptionKey: "macroTemplate.timedBuff.description",
    repeat: { type: "loop", intervalMs: 300_000 },
    steps: [tap("F1"), { type: "delay", ms: 1_500 }, tap("F2")]
  },
  {
    id: "hold-key",
    nameKey: "macroTemplate.holdKey.name",
    descriptionKey: "macroTemplate.holdKey.description",
    repeat: { type: "once" },
    steps: [{ type: "key", code: "KeyW", action: "hold_until_stop" }]
  }
];

/** Fills only what a template describes; name, Roles and shortcut stay as chosen. */
export function applyMacroTemplate(form: MacroFormState, template: MacroTemplate): MacroFormState {
  return {
    ...form,
    repeat: { ...template.repeat },
    steps: template.steps.map((step) => ({ ...step, id: createClientId() }) as MacroStep)
  };
}
