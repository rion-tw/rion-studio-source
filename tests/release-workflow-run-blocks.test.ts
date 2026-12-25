import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";

import { afterEach, describe, expect, it } from "vitest";

const sourceRef = "a".repeat(40);
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** The literal shell script of one step, so the shipped workflow text is what runs. */
function runBlock(workflowPath: string, stepName: string): string {
  const workflow = readFileSync(workflowPath, "utf8").replace(/\r\n/gu, "\n");
  const step = workflow.slice(workflow.indexOf(`- name: ${stepName}\n`));
  const lines = step.slice(step.indexOf("run: |\n") + "run: |\n".length).split("\n");
  const end = lines.findIndex((line) => line !== "" && !line.startsWith("          "));
  return lines.slice(0, end < 0 ? undefined : end).map((line) => line.slice(10)).join("\n");
}

function runStep(input: {
  environment: Record<string, string>;
  script: string;
  stubs: Record<string, string>;
}) {
  const root = mkdtempSync(join(tmpdir(), "rion-workflow-step-"));
  roots.push(root);
  const bin = join(root, "bin");
  mkdirSync(bin);
  for (const [name, body] of Object.entries(input.stubs)) {
    writeFileSync(join(bin, name), `#!/bin/bash\nset -euo pipefail\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const outputPath = join(root, "output");
  writeFileSync(outputPath, "");
  const result = spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", input.script], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      GITHUB_OUTPUT: outputPath,
      GITHUB_REPOSITORY: "example/source",
      PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
      ...input.environment
    }
  });
  return { output: readFileSync(outputPath, "utf8"), status: result.status, stderr: result.stderr };
}

// The release jobs run on ubuntu-latest; the Windows runner has no stub-able bash PATH.
describe.skipIf(process.platform === "win32")("release workflow run blocks", () => {
  const plan = JSON.stringify({
    has_release: true, release_tag: "v1.2.3", release_version: "1.2.3", source_sha: sourceRef
  });
  const metadata = JSON.stringify({
    artifact_name: "electron-release-assets-1.2.3", build_result: "success", has_release: true,
    release_tag: "v1.2.3", release_version: "1.2.3", source_sha: sourceRef
  });
  const awaitPreflight = (conclusion: string) => runStep({
    environment: { SOURCE_REF: sourceRef },
    script: runBlock(".github/workflows/release.yml", "Require a matching successful Electron preflight"),
    stubs: {
      gh: [
        'case "$*" in',
        `  *"/runs?event=push"*) echo '{"workflow_runs":[{"id":7,"head_sha":"${sourceRef}","created_at":"2026-01-01T00:00:00Z"}]}' ;;`,
        "  *--jq*.status*) echo completed ;;",
        `  *--jq*.conclusion*) echo '${conclusion}' ;;`,
        `  "run download 7 "*) echo '${metadata}' > preflight-metadata/release-preflight.json ;;`,
        '  *) echo "unexpected gh call: $*" >&2; exit 64 ;;',
        "esac"
      ].join("\n"),
      pnpm: `echo '${plan}'`
    }
  });

  it("releases from a successful preflight", () => {
    const result = awaitPreflight("success");
    expect(result.status, result.stderr).toBe(0);
    expect(result.output).toContain("has_release=true\npreflight_run_id=7\n");
  });

  it.each(["failure", "cancelled", ""])(
    "rejects a preflight that concluded %j even when its metadata was uploaded",
    (conclusion) => {
      const result = awaitPreflight(conclusion);
      expect(result.status).not.toBe(0);
      expect(result.output).toBe("");
      expect(result.stderr).toContain("Electron release preflight 7 concluded");
    }
  );

  const resolveResume = (availableAssets: number) => runStep({
    environment: { TAG: "v1.2.3" },
    script: runBlock(".github/workflows/resume-release.yml", "Validate resumable semantic release"),
    stubs: {
      gh: [
        'case "$*" in',
        `  "release view v1.2.3 "*) echo '{"tagName":"v1.2.3","isDraft":true}' ;;`,
        "  *desktop-release-preflight.yml/runs*) echo 7 ;;",
        `  *"/actions/runs/7/artifacts?name=electron-release-assets-1.2.3"*) echo ${availableAssets} ;;`,
        '  *) echo "unexpected gh call: $*" >&2; exit 64 ;;',
        "esac"
      ].join("\n"),
      git: [
        'case "$1" in',
        "  describe) echo v1.2.3 ;;",
        `  rev-parse) echo ${sourceRef} ;;`,
        "  fetch|merge-base) ;;",
        "  *) exit 64 ;;",
        "esac"
      ].join("\n")
    }
  });

  it.each([
    { assets: 1, expected: "preflight_run_id=7\n", outcome: "reuses a preflight that still holds the release assets" },
    { assets: 0, expected: "preflight_run_id=\n", outcome: "rebuilds when the preflight assets expired or never existed" }
  ])("$outcome", ({ assets, expected }) => {
    const result = resolveResume(assets);
    expect(result.status, result.stderr).toBe(0);
    expect(result.output).toContain(expected);
  });
});
