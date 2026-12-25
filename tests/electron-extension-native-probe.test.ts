import { execFile } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

describe("native extension compatibility probe", () => {
  it("runs the representative service-worker APIs and native DNR flow", async () => {
    const [probe, runner] = await Promise.all([
      readFile("scripts/electronExtensionCompatibilityProbe.ts", "utf8"),
      readFile("scripts/verifyElectronExtensions.mjs", "utf8")
    ]);

    for (const expected of [
      "chrome.permissions.onRemoved.addListener",
      "chrome.webNavigation.onCompleted.addListener",
      "chrome.notifications.getPermissionLevel",
      "chrome.storage.session.set",
      "chrome.offscreen.createDocument",
      "chrome.declarativeNetRequest.getEnabledRulesets"
    ]) expect(probe).toContain(expected);
    expect(runner).toContain("electronExtensionCompatibilityProbe.ts");
    expect(runner).toContain("out/preload/extensionCompat.cjs");
  });

  // The verifiers refuse to run away from a native desktop host.
  it.runIf(process.platform === "darwin")("reads completion evidence written after the probe host exits", async () => {
    const root = await mkdtemp(join(tmpdir(), "rion-late-probe-"));
    try {
      const executable = join(root, "host");
      await writeFile(executable,
        '#!/bin/sh\n(sleep 0.2; echo "{\\"phase\\":\\"$RION_DNR_ALLOCATION_PROBE_PHASE\\"}") &\n');
      await chmod(executable, 0o755);
      const { stdout } = await promisify(execFile)(process.execPath,
        ["scripts/verifyElectronExtensionRulesetAllocation.mjs"],
        { env: { ...process.env, RION_EXTENSION_PROBE_EXECUTABLE: executable } });
      expect(stdout).toBe('{"phase":"seed"}\n{"phase":"restart"}\n');
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});
