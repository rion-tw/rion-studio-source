import { readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, posix } from "node:path";

import { describe, expect, it } from "vitest";

const read = (name: string) =>
  readFileSync(`.github/workflows/${name}`, "utf8").replace(/\r\n/gu, "\n");

/** Every `- name:` step with the lines that belong to it. */
function steps(workflow: string): string[] {
  return workflow.split(/\n(?= {6}- )/u).slice(1)
    .map((step) => step.split(/\n(?= {2}\S)/u)[0]!);
}

/** Packages reachable through the static imports of a repository script. */
function packageImports(path: string, seen = new Set<string>()): string[] {
  if (seen.has(path)) return [];
  seen.add(path);
  const source = readFileSync(path, "utf8");
  return [...source.matchAll(/^(?:import\s+|import\b[^"';]*\sfrom\s+|export\b[^"';()]*\sfrom\s+)["']([^"']+)["']/gmu)]
    .map((match) => match[1]!)
    .flatMap((specifier) => {
      if (specifier.startsWith(".")) return packageImports(posix.join(dirname(path), specifier), seen);
      return specifier.startsWith("node:") || builtinModules.includes(specifier) ? [] : [specifier];
    });
}

describe("CI workflow integrity", () => {
  const ci = read("ci.yml");

  it("validates the triggering commit in every job, including reruns after main moved", () => {
    const checkouts = steps(ci).filter((step) => step.includes("uses: actions/checkout@"));
    expect(checkouts.length).toBeGreaterThan(1);
    for (const step of checkouts) expect(step).toContain("ref: ${{ inputs.ref || github.sha }}");
  });

  it("keeps cross-job artifacts reachable when only failed jobs are rerun", () => {
    const downloads = steps(ci).filter((step) => step.includes("uses: actions/download-artifact@"));
    expect(downloads.length).toBeGreaterThan(0);
    for (const step of downloads) expect(step).not.toContain("github.run_attempt");
  });

  it("keeps every Rust cache that main reuses from expiring between releases", () => {
    const sharedKeys = (name: string) => [...read(name).matchAll(
      /shared-key: ([a-z-]+)-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}/gu
    )].map((match) => match[1]!);
    const keepWarm = read("rust-cache-keep-warm.yml");
    // The nightly sanitizer key changes with each toolchain, so nothing can keep it.
    const expected = [...sharedKeys("ci.yml"), ...sharedKeys("desktop-release-build.yml")]
      .filter((key) => key !== "sanitizer");
    expect(expected).toHaveLength(5);
    const listed = [
      ...keepWarm.match(/\n {8}key: \[([^\]]+)\]/u)![1]!.split(", "),
      ...[...keepWarm.matchAll(/\n {12}key: ([a-z-]+)/gu)].map((match) => match[1]!)
    ];
    expect(listed.sort()).toEqual(expected.sort());
    // Eviction happens after seven unused days.
    expect(Number(/cron: "\d+ \d+ \*\/(\d+) \* \*"/u.exec(keepWarm)![1])).toBeLessThan(7);
    // Only a restore is documented to count as use.
    expect(keepWarm).not.toContain("lookup-only");
    expect(keepWarm).toContain('save-if: "false"');
    expect(keepWarm).toContain("run: rustup show active-toolchain");
  });

  it("never lets the Windows default shell hide an earlier command's failure", () => {
    const multiline = steps(ci).filter((step) => /\n {8}run: \|/u.test(step));
    expect(multiline.length).toBeGreaterThan(1);
    for (const step of multiline) expect(step, step.split("\n")[0]).toMatch(/\n {8}shell: (?:bash|pwsh)\n/u);
  });

  it("installs dependencies in every enabled job whose scripts import a package", () => {
    let checked = 0;
    for (const name of readdirSync(".github/workflows").filter((entry) => entry.endsWith(".yml"))) {
      const workflow = read(name);
      const jobs = workflow.slice(workflow.indexOf("\njobs:\n")).split(/\n(?= {2}[a-z][\w-]*:\n)/u).slice(1);
      for (const job of jobs) {
        if (job.includes("if: ${{ false")) continue;
        const scripts = new Set([...job.matchAll(/(?:node |")(?:\.\/)?(scripts\/[\w/.-]+\.mjs)/gu)].map((match) => match[1]!));
        const packages = [...scripts].flatMap((script) => packageImports(script));
        if (packages.length === 0) continue;
        checked += 1;
        const install = job.indexOf("run: pnpm install --frozen-lockfile");
        const firstUse = Math.min(...[...scripts].filter((script) => packageImports(script).length > 0)
          .map((script) => job.indexOf(script)));
        expect(install, `${name}: ${job.split(":")[0]!.trim()} needs ${packages.join(", ")}`).toBeGreaterThan(-1);
        expect(install, name).toBeLessThan(firstUse);
      }
    }
    expect(checked).toBeGreaterThan(1);
  });

  it("runs the storage deletion safety tests where pruning can delete", () => {
    const step = steps(ci).find((candidate) => candidate.includes("run: pnpm run test:storage"));
    expect(step).toContain("if: runner.os == 'macOS'");
  });

  it("passes the requested extended E2E ref to scripts as data", () => {
    const scripts = steps(read("desktop-e2e-extended.yml"))
      .filter((step) => step.includes("run: |"))
      .map((step) => step.slice(step.indexOf("run: |")));
    expect(scripts).toHaveLength(2);
    for (const script of scripts) expect(script).not.toContain("${{");
  });
});
