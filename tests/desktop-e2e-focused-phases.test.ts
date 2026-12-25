import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { resolveDesktopE2eFocusedPhases } from "../scripts/desktopE2eFocusedPhases.mjs";
import { resolveDesktopE2eProfile } from "../scripts/desktopE2eManifest.mjs";
import { focusedPhaseDependencies, phaseNamespaces } from "../scripts/desktopE2ePhaseTopology.mjs";
import { withChromiumMacroCutoverNativePrerequisites } from
  "../scripts/desktopE2eChromiumMacroCutoverEvidence.mjs";

const seed = "chromium-tabs-visible-seed";
const restart = "chromium-tabs-visible-restart";
const hardware = "chromium-native-window-display-extended";
const dependencies = new Map([[restart, [seed]], [hardware, [restart]]]);
const manifest = JSON.parse(readFileSync("docs/e2e-coverage.json", "utf8"));

describe("focused desktop E2E prerequisites", () => {
  it.each([
    { platform: "darwin", profile: "chromium-macos-appkit-hardware-extended" },
    { platform: "win32", profile: "chromium-windows-hardware-extended" }
  ])("includes seed before restart and hardware on $platform", ({ platform, profile }) => {
    const configuredPhases = resolveDesktopE2eProfile(manifest, profile).phases;
    const selectedPhases = resolveDesktopE2eFocusedPhases({
      configuredPhases, dependencies, phase: hardware
    });
    expect(withChromiumMacroCutoverNativePrerequisites({ platform, selectedPhases }))
      .toEqual([seed, restart, hardware]);
    expect(resolveDesktopE2eFocusedPhases({ configuredPhases, dependencies, phase: restart }))
      .toEqual([seed, restart]);
  });

  it("runs each shared prerequisite exactly once in dependency order", () => {
    const configuredPhases = ["seed", "a", "b", "final"];
    const graph = new Map([
      ["a", ["seed"]], ["b", ["seed", "a"]], ["final", ["a", "b", "seed"]]
    ]);
    expect(resolveDesktopE2eFocusedPhases({
      configuredPhases, dependencies: graph, phase: "final"
    })).toEqual(configuredPhases);
    expect(graph.get("final")).toEqual(["a", "b", "seed"]);
  });

  it("rejects an unavailable transitive seed before launching an app", () => {
    expect(() => resolveDesktopE2eFocusedPhases({
      configuredPhases: [restart, hardware], dependencies, phase: hardware
    })).toThrow(`prerequisite ${seed} is not part of the selected profile`);
  });

  it("rejects cycles instead of returning an incomplete plan", () => {
    expect(() => resolveDesktopE2eFocusedPhases({
      configuredPhases: [seed, restart],
      dependencies: new Map([[restart, [seed]], [seed, [restart]]]), phase: restart
    })).toThrow(`prerequisite cycle at ${restart}`);
  });

  it("runs a phase with no prerequisites exactly once", () => {
    expect(resolveDesktopE2eFocusedPhases({
      configuredPhases: [seed, restart], dependencies, phase: seed
    })).toEqual([seed]);
  });

  describe.each(["chromium-macos-appkit-smoke", "chromium-windows-smoke"])("%s", (profile) => {
    const configuredPhases = resolveDesktopE2eProfile(manifest, profile).phases;
    const resolve = (phase: string) => resolveDesktopE2eFocusedPhases({
      configuredPhases, dependencies: focusedPhaseDependencies, phase
    });

    it("runs the gap dividers before app CRUD renames the entities they look up", () => {
      expect(resolve("chromium-app-crud-final-restart")).toEqual([
        "chromium-entity-persistence-seed",
        "chromium-entity-persistence-restart",
        "chromium-workspace-web-slot-seed",
        "chromium-workspace-web-slot-restart",
        "chromium-workspace-gap-dividers-seed",
        "chromium-workspace-gap-dividers-restart",
        "chromium-workspace-web-fullscreen-seed",
        "chromium-workspace-web-fullscreen-restart",
        "chromium-fullscreen-toolbar-seed",
        "chromium-fullscreen-toolbar-restart",
        "chromium-quick-access-seed",
        "chromium-quick-access-restart",
        "chromium-settings-persistence-seed",
        "chromium-settings-persistence-restart",
        "chromium-macro-ui-seed",
        "chromium-macro-ui-restart",
        "chromium-macro-native-effect",
        "chromium-app-crud-mutations",
        "chromium-app-crud-cleanup",
        "chromium-app-crud-final-restart"
      ]);
    });

    it("keeps phases that share user data in profile order for every focused run", () => {
      const namespace = (phase: string) => phaseNamespaces.get(phase) ?? phase;
      for (const phase of configuredPhases) {
        const resolved = resolve(phase);
        for (const member of resolved) {
          const shared = resolved.filter(other => namespace(other) === namespace(member));
          expect(shared, phase).toEqual(configuredPhases.filter(other => shared.includes(other)));
        }
      }
    });
  });
});
