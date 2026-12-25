import type { BrowserAction } from "../../shared/generated";

/** Browser actions that land on one resolved point of the game surface. */
export type PointerBrowserAction = Extract<
  BrowserAction,
  { type: "click" | "wheel" | "pointer" }
>;

export function isPointerBrowserAction(
  action: BrowserAction
): action is PointerBrowserAction {
  return action.type === "click" || action.type === "wheel" || action.type === "pointer";
}
