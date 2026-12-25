import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

// The E2E addon swizzles live AppKit methods. This fixture proves in real
// Objective-C that each wrapper forwards exactly once, without ordering a
// window front or submitting input. Other platforms cannot compile it.
describe.skipIf(process.platform !== "darwin")("AppKit resize diagnostic hooks", () => {
  it("forwards every witnessed method unchanged", async () => {
    const execute = promisify(execFile);
    const directory = await mkdtemp(join(tmpdir(), "rion-resize-hooks-"));
    try {
      const executable = join(directory, "forwarding-fixture");
      await execute("/usr/bin/xcrun", [
        "clang++", "-std=c++20", "-fobjc-arc", "-fblocks", "-Wall", "-Wextra", "-Werror", "-framework", "AppKit",
        "tests/fixtures/appkit-resize-diagnostic-hooks.mm", "-o", executable
      ]);
      const { stdout } = await execute(executable);
      expect(JSON.parse(stdout)).toMatchObject({ status: "passed", nativeForwardingOnly: true, caseCount: 28 });
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  }, 120_000);
});
