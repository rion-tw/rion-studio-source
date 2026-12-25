/**
 * Splits one desktop E2E profile across parallel runners without separating
 * phases that share state. Phases joined by a focused-run prerequisite or by a
 * user-data namespace always land in the same shard, keep their profile order,
 * and run on one fresh runner exactly as they do in an unsharded run.
 */

/** CI seconds an unlisted phase takes on the slower platform. */
const DEFAULT_PHASE_WEIGHT = 14;

/**
 * Seconds per phase on the slower platform, measured from CI run 47622742327.
 * Phases near the default stay unlisted. The first two were 377 and 299 seconds
 * in that run, before their harness cost fell. Their values here are estimates:
 * a local macOS comparison saved more, and Windows has not been measured. Replace
 * them with the next CI measurement.
 */
export const DESKTOP_E2E_PHASE_WEIGHTS = Object.freeze({
  "chromium-workspace-gap-dividers-seed": 248,
  "chromium-tabs-visible-seed": 215,
  "chromium-macro-cutover-keyboard": 91,
  "chromium-tab-tearout": 77,
  "chromium-system-settings": 74,
  "chromium-extensions-seed": 72,
  "chromium-extension-filtering": 66,
  "chromium-workspace-shared-role": 52,
  "chromium-fullscreen-toolbar-seed": 48,
  "chromium-extensions-context-menu": 46,
  "chromium-workspace-web-fullscreen-seed": 45,
  "chromium-workspace-web-only-seed": 43,
  "chromium-tabs-visible-restart": 42,
  "chromium-shell-smoke": 37,
  "chromium-fullscreen-toolbar-restart": 33,
  "chromium-game-window-ui-seed": 33,
  "chromium-app-crud-mutations": 33,
  "chromium-macro-background-tab": 32,
  "chromium-workspaces-recovery": 29,
  "chromium-chrome-profile-import-seed": 29,
  "chromium-workspace-web-slot-seed": 28,
  "chromium-macro-cutover-terminal-cleanup-seed": 28,
  "chromium-macro-cutover-topology-seed": 27,
  "chromium-macro-ui-seed": 25,
  "chromium-role-session-isolation-seed": 25,
  "chromium-workspace-gap-dividers-restart": 24,
  "chromium-entity-persistence-seed": 23,
  "chromium-macro-ui-restart": 23,
  "chromium-controlled-role-reload": 23,
  "chromium-mixed-recovery-seed": 23,
  "chromium-macro-cutover-input-recovery": 22,
  "chromium-workspace-web-fullscreen-restart": 21
});

/** Parses `--shard=index/count` (1-based); returns undefined when absent. */
export function parseDesktopE2eShard(argument) {
  if (argument === undefined) return undefined;
  const match = /^([1-9]\d*)\/([1-9]\d*)$/u.exec(argument);
  if (!match) throw new Error(`Desktop E2E shard must be index/count, got ${argument}.`);
  const index = Number(match[1]);
  const count = Number(match[2]);
  if (index > count || count > 8) {
    throw new Error(`Desktop E2E shard ${argument} is outside 1..count (at most 8).`);
  }
  return Object.freeze({ count, index });
}

/**
 * @param {Readonly<{
 *   phases: readonly string[];
 *   dependencies: ReadonlyMap<string, readonly string[]>;
 *   namespaces: ReadonlyMap<string, string>;
 *   prerequisites?: (phase: string) => readonly string[];
 *   count: number;
 *   weights?: Readonly<Record<string, number>>;
 * }>} input
 * @returns {string[][]} one ordered phase list per shard
 */
export function partitionDesktopE2ePhases({
  phases, dependencies, namespaces, prerequisites = () => [], count,
  weights = DESKTOP_E2E_PHASE_WEIGHTS
}) {
  if (!Number.isInteger(count) || count < 1) throw new Error("Desktop E2E shard count must be positive.");
  if (new Set(phases).size !== phases.length) throw new Error("Desktop E2E profile repeats a phase.");
  const order = new Map(phases.map((phase, index) => [phase, index]));
  const parent = new Map(phases.map(phase => [phase, phase]));
  const find = (phase) => {
    let root = phase;
    while (parent.get(root) !== root) root = parent.get(root);
    parent.set(phase, root);
    return root;
  };
  const join = (left, right) => {
    // A prerequisite outside the profile cannot run here; the unsharded runner
    // rejects it the same way when a focused phase needs it.
    if (!order.has(right)) {
      throw new Error(`Desktop E2E prerequisite ${right} of ${left} is not part of the profile.`);
    }
    const a = find(left);
    const b = find(right);
    if (a !== b) parent.set(order.get(a) < order.get(b) ? b : a, order.get(a) < order.get(b) ? a : b);
  };
  const byNamespace = new Map();
  for (const phase of phases) {
    for (const dependency of dependencies.get(phase) ?? []) join(phase, dependency);
    for (const prerequisite of prerequisites(phase)) if (prerequisite !== phase) join(phase, prerequisite);
    const namespace = namespaces.get(phase);
    if (namespace === undefined) continue;
    if (byNamespace.has(namespace)) join(phase, byNamespace.get(namespace));
    else byNamespace.set(namespace, phase);
  }
  const groups = new Map();
  for (const phase of phases) {
    const root = find(phase);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(phase);
  }
  const weighted = [...groups.values()].map((members) => ({
    members,
    first: order.get(members[0]),
    weight: members.reduce((total, phase) => total + (weights[phase] ?? DEFAULT_PHASE_WEIGHT), 0)
  })).sort((a, b) => b.weight - a.weight || a.first - b.first);
  const shards = Array.from({ length: count }, () => ({ members: [], weight: 0 }));
  for (const group of weighted) {
    const lightest = shards.reduce((best, shard) => shard.weight < best.weight ? shard : best);
    lightest.members.push(...group.members);
    lightest.weight += group.weight;
  }
  return shards.map(shard => shard.members.sort((a, b) => order.get(a) - order.get(b)));
}
