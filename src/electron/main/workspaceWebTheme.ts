import type { ResolvedTheme } from "../../shared/types";

// Presentation cache: updated only after Core acknowledges setRuntimeTheme.
let theme: ResolvedTheme = "light";
const listeners = new Set<() => void>();

export function readWorkspaceWebTheme(): ResolvedTheme {
  return theme;
}

export function subscribeWorkspaceWebTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Runs every presentation consumer even when one fails, then surfaces the
 * failure. One host's throw must not leave the others on the old setting.
 */
export function notifyWorkspaceAppearanceListeners(
  consumers: Iterable<() => void>,
  failures: unknown[] = []
): unknown[] {
  for (const listener of [...consumers]) {
    try { listener(); } catch (error) { failures.push(error); }
  }
  return failures;
}

export function throwWorkspaceAppearanceFailures(failures: readonly unknown[]): void {
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) {
    throw new AggregateError(failures, "Workspace appearance consumers failed.");
  }
}

export function updateWorkspaceWebTheme(next: ResolvedTheme): void {
  if (theme === next) return;
  theme = next;
  // EventBound: consumers follow the acknowledged setting, without polling.
  throwWorkspaceAppearanceFailures(notifyWorkspaceAppearanceListeners(listeners));
}
