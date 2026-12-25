import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import config, { windowsNativeProcessTests, windowsProjects } from "../vitest.config";

const WINDOWS_ONLY =
  /\.(?:runIf\(process\.platform === "win32"\)|skipIf\(process\.platform !== "win32"\))/u;

describe("Vitest suite topology", () => {
  it("runs every Windows-only test in the bounded native process group", () => {
    const windowsOnly = readdirSync("tests", { recursive: true, encoding: "utf8" })
      .map((name) => `tests/${name.replaceAll("\\", "/")}`)
      .filter((name) => /\.test\.tsx?$/u.test(name) && WINDOWS_ONLY.test(readFileSync(name, "utf8")));
    expect(windowsOnly.sort()).toEqual([...windowsNativeProcessTests].sort());
  });

  it("gives each file to exactly one group and never overlaps the groups", () => {
    const [native, portable] = windowsProjects(4);
    expect(native!.test).toMatchObject({
      include: windowsNativeProcessTests, maxWorkers: 2, sequence: { groupOrder: 0 }
    });
    expect(portable!.test).toMatchObject({
      exclude: windowsNativeProcessTests, maxWorkers: 3, sequence: { groupOrder: 1 }
    });
    expect(portable!.test).not.toHaveProperty("include");
    expect([1, 2, 3, 8].map((cores) => windowsProjects(cores)[1]!.test.maxWorkers)).toEqual([2, 2, 2, 7]);
  });

  it("keeps per-file isolation in worker threads", () => {
    expect(config.test).toMatchObject({ pool: "threads", testTimeout: 30_000 });
    expect(config.test).not.toHaveProperty("isolate");
  });
});
