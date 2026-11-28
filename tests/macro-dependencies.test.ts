import { describe, expect, it } from "vitest";

import {
  findMacroIdsWithUnassignedDependency,
  findUnassignedMacroDependency
} from "../src/shared/macroDependencies";
import type { Macro } from "../src/shared/types";

type Node = Pick<Macro, "id" | "roleIds" | "steps" | "executionMode">;

function node(id: string, calls: string[], options: { assigned?: boolean; sourceRole?: boolean } = {}): Node {
  return {
    id,
    roleIds: options.assigned === false ? [] : ["role-1"],
    ...(options.sourceRole ? { executionMode: "source_role" as const } : {}),
    steps: calls.map((macroId, index) => ({ id: `${id}-step-${index}`, type: "macro" as const, macroId }))
  };
}

function perMacroResult(macros: Node[]): Set<string> {
  return new Set(macros.filter((macro) => findUnassignedMacroDependency(macros, macro.id)).map((macro) => macro.id));
}

describe("unassigned macro dependency index", () => {
  it("matches the per-macro search on cycles, missing targets, duplicates, and source-role macros", () => {
    const macros = [
      node("a", ["b", "missing"]),
      node("b", ["c"]),
      node("c", ["b", "d"]),
      node("d", [], { assigned: false }),
      node("e", ["e"]),
      node("f", ["g"]),
      node("g", [], { assigned: false, sourceRole: true }),
      node("h", ["dup"]),
      node("dup", [], { assigned: false }),
      // The later duplicate wins, exactly as the per-macro search's id map does.
      node("dup", []),
      node("i", ["j"], { assigned: false }),
      node("j", ["a"])
    ];

    const indexed = findMacroIdsWithUnassignedDependency(macros);
    expect(indexed).toEqual(perMacroResult(macros));
    expect([...indexed].sort()).toEqual(["a", "b", "c", "d", "i", "j"]);
  });

  it("indexes a long call chain reading each macro's steps once", () => {
    const count = 20_000;
    let stepReads = 0;
    const macros = Array.from({ length: count }, (_, index) => {
      const macro = index === count - 1
        ? node(`m${index}`, [], { assigned: false })
        : node(`m${index}`, [`m${index + 1}`]);
      const { steps } = macro;
      // Count work deterministically instead of timing it: per-macro searches
      // read ~count²/2 = 200M step lists here, the index reads each one once.
      return Object.defineProperty(macro, "steps", {
        get: () => { stepReads += 1; return steps; },
        enumerable: true
      });
    });

    const indexed = findMacroIdsWithUnassignedDependency(macros);

    expect(indexed.size).toBe(count);
    expect(stepReads).toBe(count);
    const sample = macros.filter((_, index) => index % 2_000 === 0);
    for (const macro of sample) {
      expect(Boolean(findUnassignedMacroDependency(macros, macro.id))).toBe(indexed.has(macro.id));
    }
  });
});
