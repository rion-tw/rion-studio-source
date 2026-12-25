import { spawn } from "node:child_process";
import { once } from "node:events";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { resolveDesktopE2ePhaseOutcome } from "../scripts/desktopE2ePhaseOutcome.mjs";

const phase = {
  exitCode: 0, expectsForcedTermination: false, forcedTermination: false, phase: "chromium-example"
};
const evidenceError = new Error("unable to open database file");

describe("desktop E2E phase outcome", () => {
  it("passes a phase whose journey and evidence both succeeded", () => {
    expect(resolveDesktopE2ePhaseOutcome(phase)).toEqual({ status: "PASS" });
    expect(resolveDesktopE2ePhaseOutcome({
      ...phase, exitCode: 1, expectsForcedTermination: true, forcedTermination: true
    })).toEqual({ status: "EXPECTED_FORCE_TERMINATION" });
  });

  it("keeps a failed journey ahead of the evidence it could not produce", () => {
    // An application that dies at startup leaves no database to snapshot.
    const outcome = resolveDesktopE2ePhaseOutcome({ ...phase, evidenceError, exitCode: 1 });
    expect(outcome.status).toBe("FAIL");
    expect(String(outcome.failure)).toBe("Error: Desktop E2E phase chromium-example failed (1)");
    expect((outcome.failure as Error).cause).toBe(evidenceError);

    const blocked = resolveDesktopE2ePhaseOutcome({
      ...phase, blocked: "BLOCKED: no second display", evidenceError, exitCode: 1
    });
    expect(blocked.status).toBe("BLOCKED");
    expect(String(blocked.failure)).toBe("Error: BLOCKED: no second display");
  });

  it("fails a passing journey, or an expected forced termination, on its evidence", () => {
    expect(resolveDesktopE2ePhaseOutcome({ ...phase, evidenceError }))
      .toEqual({ failure: evidenceError, status: "FAIL" });
    for (const forcedTermination of [true, false]) {
      expect(resolveDesktopE2ePhaseOutcome({
        ...phase, evidenceError, exitCode: 1, expectsForcedTermination: true, forcedTermination
      })).toEqual({ failure: evidenceError, status: "FAIL" });
    }
  });
});

const processGroupModule = pathToFileURL("scripts/desktopE2eProcessGroup.mjs").href;

// Detached phase groups exist only on macOS; the POSIX signal contract is shared with Linux.
describe.skipIf(process.platform === "win32")("desktop E2E phase process group", () => {
  it("ends the detached phase group when its runner is interrupted", async () => {
    const runner = spawn(process.execPath, ["--input-type=module", "-e", `
      import { spawn } from "node:child_process";
      import { ownDesktopE2eProcessGroup } from ${JSON.stringify(processGroupModule)};
      const group = spawn("/bin/sh", ["-c", "sleep 300 & wait"], { detached: true, stdio: "ignore" });
      ownDesktopE2eProcessGroup(group.pid, () => process.stdout.write("interrupted\\n"));
      process.stdout.write(group.pid + "\\n");
      setInterval(() => undefined, 1_000);
    `], { stdio: ["ignore", "pipe", "inherit"] });
    runner.stdout.setEncoding("utf8");
    let output = "";
    runner.stdout.on("data", (chunk: string) => { output += chunk; });
    await vi.waitFor(() => expect(output).toMatch(/^\d+\n/u), { timeout: 10_000 });
    const group = Number.parseInt(output, 10);
    try {
      runner.kill("SIGINT");
      const [, signal] = await once(runner, "close") as [number | null, string | null];
      expect(signal).toBe("SIGINT");
      expect(output).toContain("interrupted");
      await vi.waitFor(() => expect(() => process.kill(-group, 0)).toThrow(/ESRCH/u), { timeout: 10_000 });
    } finally {
      try { process.kill(-group, "SIGKILL"); } catch { /* already gone */ }
      runner.kill("SIGKILL");
    }
  });
});
