import { describe, expect, it } from "vitest";

import { parseCoreEvents } from "../src/electron/core/coreEventValidation";
import type { CoreEvent, LogSource } from "../src/shared/generated";

const LOG_SOURCES = [
  "main",
  "preload",
  "renderer",
  "ipc",
  "browser",
  "extension",
  "macro",
  "persistence",
  "update"
] as const satisfies readonly LogSource[];
const LOG_SOURCES_ARE_EXHAUSTIVE: Exclude<LogSource, typeof LOG_SOURCES[number]> extends never
  ? true
  : never = true;

const extensionPackage = {
  id: "a".repeat(32),
  name: "Fixture",
  version: "1.0",
  permissions: ["storage"],
  sha256: "0".repeat(64),
  directory: "/managed/extensions/fixture",
  enabledRoleIds: ["role-a"],
  applyToAllRoles: false,
  removed: false
};

function extensionsChanged(packageRecord: Record<string, unknown>, roles: unknown[] = []): string {
  return JSON.stringify([{
    type: "extensionsChanged",
    snapshot: {
      revision: 4,
      installed: [packageRecord],
      roles
    }
  }]);
}

describe("Core extension event validation", () => {
  it("accepts captured entries from every shared log source", () => {
    expect(LOG_SOURCES_ARE_EXHAUSTIVE).toBe(true);
    for (const source of LOG_SOURCES) {
      expect(() => parseCoreEvents(JSON.stringify([{
        type: "logEntriesCaptured",
        entries: [{
          id: `log-${source}`,
          timestamp: "2026-09-13T20:02:16.042Z",
          level: "debug",
          source,
          event: "diagnostic",
          message: "captured",
          sessionId: "session-1"
        }]
      }]))).not.toThrow();
    }
  });

  it("accepts the events that end a macro run, a timer and a play session", () => {
    const run = {
      id: "run-1", macroId: "macro-1", macroName: "Heal", roleIds: ["role-a"],
      startedAt: "2026-12-25T11:45:39Z", endedAt: "2026-12-25T11:45:41Z",
      iterations: 2, trial: false
    };
    const accepted: CoreEvent[] = [
      { type: "macroRunFinished", run: { ...run, outcome: "completed" } },
      {
        type: "macroRunFinished",
        run: { ...run, error: "MACRO_FAILED", failedRoleId: "role-a", outcome: "failed" }
      },
      {
        type: "roleTimerElapsed",
        timer: {
          id: "timer-1", roleId: "role-a", durationSeconds: 60,
          endsAt: "2026-12-25T11:46:39Z", elapsed: true
        }
      },
      { type: "playBreakReminder", minutes: 120 }
    ];
    expect(parseCoreEvents(JSON.stringify(accepted))).toEqual(accepted);
    for (const event of accepted) {
      expect(() => parseCoreEvents(JSON.stringify([{ ...event, extra: true }]))).toThrow();
    }
  });

  it("accepts backward-compatible display metadata", () => {
    const parsed = parseCoreEvents(extensionsChanged({
      ...extensionPackage,
      description: "A fixture extension.",
      iconDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      sizeBytes: 2_048
    }));

    expect(parsed).toHaveLength(1);
  });

  it("accepts legacy package records without display metadata", () => {
    expect(() => parseCoreEvents(extensionsChanged(extensionPackage))).not.toThrow();
  });

  it("accepts the pages a person can open and rejects anything else in their place", () => {
    for (const pages of [
      { action: true, options: false }, { action: false, options: true }
    ]) {
      expect(() => parseCoreEvents(extensionsChanged({ ...extensionPackage, pages }))).not.toThrow();
    }
    for (const pages of [
      null, {}, { action: true }, { action: "popup.html", options: false },
      { action: true, options: true, unexpected: true }
    ]) {
      expect(() => parseCoreEvents(extensionsChanged({ ...extensionPackage, pages })))
        .toThrow("The Core event batch is invalid.");
    }
  });

  it("rejects invalid metadata and unknown package fields", () => {
    expect(() => parseCoreEvents(extensionsChanged({ ...extensionPackage, sizeBytes: -1 })))
      .toThrow("The Core event batch is invalid.");
    expect(() => parseCoreEvents(extensionsChanged({ ...extensionPackage, unexpected: true })))
      .toThrow("The Core event batch is invalid.");
  });

  it("accepts each Role lease exactly as Core serializes its per-package outcomes", () => {
    const blocked = "b".repeat(32);
    const role = {
      roleId: "role-a", leaseId: "lease-a", extensionIds: [extensionPackage.id, blocked], status: "degraded",
      outcomes: [{ extensionId: extensionPackage.id, status: "loaded" }, { extensionId: blocked, status: "degraded" }]
    };
    for (const lease of [role, { ...role, status: "loading", outcomes: [] }]) {
      expect(() => parseCoreEvents(extensionsChanged(extensionPackage, [lease]))).not.toThrow();
    }
    const { outcomes: _outcomes, ...withoutOutcomes } = role;
    for (const lease of [
      withoutOutcomes,
      { ...role, outcomes: [{ extensionId: blocked, status: "loading" }] },
      { ...role, outcomes: [{ extensionId: blocked, status: "degraded", unexpected: true }] }
    ]) {
      expect(() => parseCoreEvents(extensionsChanged(extensionPackage, [lease])))
        .toThrow("The Core event batch is invalid.");
    }
  });

  it("accepts classified permissions without conflating absent and empty metadata", () => {
    for (const requiredApiPermissions of [[], ["storage"]]) {
      expect(() => parseCoreEvents(extensionsChanged({ ...extensionPackage, requiredApiPermissions })))
        .not.toThrow();
    }
    for (const requiredApiPermissions of [null, "storage", [1]]) {
      expect(() => parseCoreEvents(extensionsChanged({ ...extensionPackage, requiredApiPermissions })))
        .toThrow("The Core event batch is invalid.");
    }
  });
});

describe("Core browser-action event validation", () => {
  const neutralizeInput = {
    type: "browserActions",
    actions: [{
      requestId: "recovery-request",
      roleId: "role-a",
      origin: "macro",
      inputEpoch: 4,
      intent: "cleanup",
      scheduledAtMs: 100,
      deadlineMs: 10_000,
      action: { type: "neutralizeInput" }
    }]
  };

  it("accepts the Core-issued neutralization recovery action", () => {
    expect(parseCoreEvents(JSON.stringify([neutralizeInput]))).toEqual([neutralizeInput]);
  });

  it("rejects unknown neutralization fields with bounded action diagnostics", () => {
    const malformed = {
      ...neutralizeInput,
      actions: [{
        ...neutralizeInput.actions[0],
        action: { type: "neutralizeInput", unexpected: true }
      }]
    };
    expect(() => parseCoreEvents(JSON.stringify([malformed]))).toThrow(
      "The Core event batch is invalid. eventIndex=0 eventType=browserActions " +
      "actionType=neutralizeInput"
    );
  });
});
