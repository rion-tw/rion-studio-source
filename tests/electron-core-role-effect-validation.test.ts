import { describe, expect, it } from "vitest";
import { isClosedCoreEffectRequest } from "../src/electron/core/coreEffectActionValidation";
import type { StateRoleRecord } from "../src/shared/generated";

// `Required` makes a new optional Role field fail type checking here: a field
// the closed boundary does not know stops every launch of that Role.
const role: Required<StateRoleRecord> = {
  id: "role-1",
  gameId: "game-1",
  name: "Knight",
  launchUrl: "https://game.example.test/",
  notes: "Daily quests",
  tags: ["main", "healer"],
  pageSettings: {
    originalFonts: true,
    effects: { enabled: true, level: "light", dimBrightSkills: true, hideHitEffects: false, density: 50 }
  },
  coverImageDataUrl: "data:image/png;base64,AA==",
  coverImageDominantColor: "#102030",
  createdAt: "2026-12-25T00:00:00.000Z",
  updatedAt: "2026-12-25T00:00:00.000Z"
};
const rect = { x: 0, y: 0, width: 1, height: 1 };

function claim(changes: Readonly<Record<string, unknown>> = {}) {
  const changed = { ...role, ...changes };
  return {
    effectId: "claim-1",
    operationId: "claim-1",
    target: { kind: "app", handleId: "role-1" },
    completionPolicy: "eventBound",
    action: {
      type: "embeddedClaimRoleSlot",
      tabId: "tab-1",
      slot: { slotId: "slot-1", role: changed, rect, zoomFactor: 1, zoomMode: "adaptive", state: "launching" },
      role: { role: changed, resolvedEngine: "chromium", rect, zoomFactor: 1, zoomMode: "adaptive" }
    }
  };
}

describe("Role records at the Core effect boundary", () => {
  it("accepts every field a saved Role can carry", () => {
    expect(isClosedCoreEffectRequest(claim())).toBe(true);
  });

  it.each([
    ["an unknown field", { nickname: "K" }],
    ["malformed tags", { tags: ["main", 1] }],
    ["an unknown page setting", { pageSettings: { originalFonts: true, volume: 1 } }],
    ["a malformed page setting", { pageSettings: { originalFonts: "yes" } }]
  ])("rejects %s", (_name, changes) => {
    expect(isClosedCoreEffectRequest(claim(changes))).toBe(false);
  });
});
