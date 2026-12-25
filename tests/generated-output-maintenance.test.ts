import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import { afterEach, describe, expect, it } from "vitest";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function checkout(): string {
  const root = mkdtempSync(join(tmpdir(), "rion-clean-output-"));
  roots.push(root);
  execFileSync("git", ["init", "-q", root]);
  writeFileSync(join(root, ".gitignore"), "/target/\n/out/\n");
  mkdirSync(join(root, "scripts"));
  copyFileSync("scripts/cleanGeneratedOutput.mjs", join(root, "scripts", "cleanGeneratedOutput.mjs"));
  for (const directory of ["target", "out"]) {
    mkdirSync(join(root, directory));
    writeFileSync(join(root, directory, "output"), "generated");
  }
  return root;
}

const clean = (root: string, ...args: string[]) =>
  spawnSync(process.execPath, [join(root, "scripts", "cleanGeneratedOutput.mjs"), ...args], { encoding: "utf8" });

describe("generated output maintenance", () => {
  it("accepts the documented `pnpm run clean:rust -- --delete` form for one group only", () => {
    const root = checkout();
    const preview = clean(root, "--rust", "--");
    expect(preview.status, preview.stderr).toBe(0);
    expect(existsSync(join(root, "target"))).toBe(true);

    const removal = clean(root, "--rust", "--", "--delete");
    expect(removal.status, removal.stderr).toBe(0);
    expect(existsSync(join(root, "target"))).toBe(false);
    expect(existsSync(join(root, "out", "output"))).toBe(true);
  });

  it("still rejects an unknown argument before touching anything", () => {
    const root = checkout();
    expect(clean(root, "--", "--delete", "--everything").status).toBe(2);
    expect(existsSync(join(root, "target", "output"))).toBe(true);
  });

  it("lists only retention paths the retention tool is allowed to prune", () => {
    const policy = JSON.parse(readFileSync("scripts/storage-retention.json", "utf8")) as {
      rules: { path: string }[];
    };
    expect(policy.rules.length).toBeGreaterThan(0);
    // The tool refuses every output Git does not ignore, so such a rule is dead.
    for (const { path } of policy.rules) {
      expect(spawnSync("git", ["check-ignore", "-q", "--", `${path}/run`]).status, path).toBe(0);
    }
  });
});
