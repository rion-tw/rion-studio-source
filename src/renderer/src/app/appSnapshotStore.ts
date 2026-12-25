import type { AppSnapshot } from "../../../shared/types";

export const EMPTY_APP_SNAPSHOT: AppSnapshot = Object.freeze({
  revision: 0,
  stateRevision: 0,
  runtimeRevision: 0,
  embeddedRuntimeState: Object.freeze({
    revision: 0,
    capturedAt: "",
    windows: [],
    tabs: []
  }),
  games: [],
  gameWindows: [],
  roles: [],
  roleStatuses: [],
  launchWorkspaces: [],
  displayTopology: Object.freeze({
    revision: 0,
    capturedAt: "",
    cause: "initial",
    displays: []
  }),
  macros: [],
  macroStatuses: [],
  quickAccessPreferences: Object.freeze({
    pinnedItems: [],
    recentItems: []
  })
});

export class AppSnapshotStore {
  private snapshot: AppSnapshot;
  private readonly listeners = new Set<() => void>();

  constructor(initialSnapshot: AppSnapshot = EMPTY_APP_SNAPSHOT) {
    this.snapshot = deepFreeze(initialSnapshot);
  }

  readonly getSnapshot = (): AppSnapshot => this.snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly commit = (snapshot: AppSnapshot): boolean => {
    if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision <= this.snapshot.revision) {
      return false;
    }
    this.snapshot = deepFreeze(reuseUnchanged(this.snapshot, snapshot));
    this.listeners.forEach((listener) => listener());
    return true;
  };

  readonly commitProjection = (
    update: (current: AppSnapshot) => AppSnapshot,
    minimumRevision = 0
  ): boolean => {
    const revision = Math.max(this.snapshot.revision + 1, minimumRevision);
    return this.commit({ ...update(this.snapshot), revision });
  };
}

/**
 * Every event carries a full copy of the snapshot, usually to report one status.
 * Returning the previous object for each part that is equal keeps memoized
 * consumers valid instead of rebuilding every open list.
 */
function reuseUnchanged<T>(previous: T, next: T): T {
  if (
    Object.is(previous, next) ||
    typeof previous !== "object" || previous === null ||
    typeof next !== "object" || next === null ||
    Array.isArray(previous) !== Array.isArray(next)
  ) {
    return next;
  }
  const before = previous as Record<string, unknown>;
  const after = next as Record<string, unknown>;
  const keys = Object.keys(after);
  const result = (Array.isArray(next) ? [] : {}) as Record<string, unknown>;
  let changed = keys.length !== Object.keys(before).length;
  for (const key of keys) {
    result[key] = reuseUnchanged(before[key], after[key]);
    changed ||= !Object.hasOwn(before, key) || !Object.is(result[key], before[key]);
  }
  return changed ? result as T : previous;
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  for (const child of Object.values(value)) {
    deepFreeze(child);
  }
  return Object.freeze(value);
}

export const appSnapshotStore = new AppSnapshotStore();
