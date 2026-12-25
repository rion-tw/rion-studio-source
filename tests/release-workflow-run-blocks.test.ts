import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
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
  files?: Record<string, string>;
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
  for (const [name, content] of Object.entries(input.files ?? {})) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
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
  return { output: readFileSync(outputPath, "utf8"), root, status: result.status, stderr: result.stderr };
}

describe("release workflow entry points", () => {
  const read = (name: string) =>
    readFileSync(`.github/workflows/${name}`, "utf8").replace(/\r\n/gu, "\n");

  it("starts no release job before CI succeeded for a push to main", () => {
    const workflow = read("release.yml");
    expect(workflow.slice(workflow.indexOf("\njobs:\n")).startsWith([
      "\njobs:",
      "  await-preflight:",
      "    if: >-",
      "      github.event.workflow_run.conclusion == 'success' &&",
      "      github.event.workflow_run.event == 'push' &&",
      "      github.event.workflow_run.head_branch == 'main'",
      ""
    ].join("\n"))).toBe(true);
    // Its first step fixes the exact commit that every later job uses.
    const gate = workflow.slice(0, workflow.indexOf("  stage-preflight-release:\n    needs:"));
    expect(gate.indexOf("id: validate")).toBeGreaterThan(0);
    expect(gate.indexOf("id: validate")).toBeLessThan(gate.indexOf("actions/checkout@"));
    expect(gate).toContain("ref: ${{ steps.validate.outputs.source_ref }}");
    // Every other job waits for that one, directly or through its needs.
    const jobs = workflow.slice(workflow.indexOf("\njobs:\n")).split(/\n {2}(?=[a-z-]+:\n)/u).slice(2);
    expect(jobs.map((job) => job.slice(0, job.indexOf(":")))).toEqual([
      "stage-preflight-release", "semantic-release", "finalize-release"
    ]);
    for (const job of jobs) expect(job).toMatch(/^ {4}needs:(?: await-preflight| *\n {6}- await-preflight)$/mu);
  });

  it("upgrades both platforms from the one release it resolved and reports", () => {
    const workflow = read("desktop-release-compatibility.yml");
    expect(workflow.match(
      /PREVIOUS_TAG: \$\{\{ needs\.resolve-previous-release\.outputs\.release_tag \}\}/gu
    )).toHaveLength(2);
    expect(workflow).toContain("value: ${{ jobs.resolve-previous-release.outputs.release_id }}");
  });
});

// The release jobs run on ubuntu-latest; the Windows runner has no stub-able bash PATH.
describe.skipIf(process.platform === "win32")("release workflow run blocks", () => {
  const plan = JSON.stringify({
    has_release: true, release_tag: "v1.2.3", release_version: "1.2.3", source_sha: sourceRef
  });
  const recorded = {
    artifact_name: "electron-release-assets-1.2.3", build_result: "success",
    compatibility_result: "success", has_release: true, previous_release_id: "41",
    release_tag: "v1.2.3", release_version: "1.2.3", source_sha: sourceRef
  };
  const run = (id: number) => JSON.stringify({ workflow_runs: [{
    id, head_sha: sourceRef, created_at: "2026-01-01T00:00:00Z",
    display_title: `Electron Release Preflight (${sourceRef})`
  }] });
  const awaitPreflight = (
    conclusion: string,
    { latest = "41", pushed = recorded, rebuilt = recorded }: {
      latest?: string; pushed?: Partial<typeof recorded>; rebuilt?: Partial<typeof recorded>;
    } = {}
  ) => runStep({
    environment: { PUBLIC_RELEASE_REPOSITORY: "rion-tw/rion-studio", SOURCE_REF: sourceRef },
    script: runBlock(".github/workflows/release.yml", "Require a matching successful Electron preflight"),
    stubs: {
      gh: [
        'case "$*" in',
        `  *"/runs?event=push"*) echo '${run(7)}' ;;`,
        `  *"/runs?event=workflow_dispatch"*) echo '${run(8)}' ;;`,
        '  "workflow run desktop-release-preflight.yml "*) echo dispatched >> dispatches ;;',
        `  "api repos/rion-tw/rion-studio/releases/latest --jq .id") echo '${latest}' ;;`,
        "  *--jq*.status*) echo completed ;;",
        `  *--jq*.conclusion*) echo '${conclusion}' ;;`,
        `  "run download 7 "*) echo '${JSON.stringify(pushed)}' > preflight-metadata/release-preflight.json ;;`,
        `  "run download 8 "*) echo '${JSON.stringify(rebuilt)}' > preflight-metadata/release-preflight.json ;;`,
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
    expect(existsSync(join(result.root, "dispatches"))).toBe(false);
  });

  it("proves the upgrade again when another public release became latest", () => {
    const result = awaitPreflight("success", {
      latest: "42", rebuilt: { ...recorded, previous_release_id: "42" }
    });
    expect(result.status, result.stderr).toBe(0);
    expect(result.output).toContain("preflight_run_id=8\n");
    expect(readFileSync(join(result.root, "dispatches"), "utf8")).toBe("dispatched\n");
  });

  it("stops when even the new preflight did not upgrade from the latest public release", () => {
    const result = awaitPreflight("success", { latest: "42" });
    expect(result.status).not.toBe(0);
    expect(result.output).toBe("");
  });

  it.each([
    { compatibility_result: "failure" },
    { compatibility_result: "skipped" },
    { compatibility_result: undefined },
    { previous_release_id: "" },
    { previous_release_id: undefined }
  ])("rejects a preflight record without a proven upgrade: %j", (missing) => {
    const result = awaitPreflight("success", { pushed: { ...recorded, ...missing } });
    expect(result.status).not.toBe(0);
    expect(result.output).toBe("");
  });

  const recordPreflight = (environment: Record<string, string>) => runStep({
    environment: {
      ARTIFACT_NAME: "electron-release-assets-1.2.3", BUILD_RESULT: "success",
      COMPATIBILITY_RESULT: "success", HAS_RELEASE: "true", PREVIOUS_RELEASE_ID: "41",
      RELEASE_TAG: "v1.2.3", RELEASE_VERSION: "1.2.3", SOURCE_REF: sourceRef, ...environment
    },
    script: runBlock(".github/workflows/desktop-release-preflight.yml", "Record release preflight metadata"),
    stubs: {}
  });
  const nothingToRelease = {
    ARTIFACT_NAME: "", BUILD_RESULT: "skipped", COMPATIBILITY_RESULT: "skipped",
    HAS_RELEASE: "false", PREVIOUS_RELEASE_ID: "", RELEASE_TAG: "", RELEASE_VERSION: ""
  };

  it("records exactly the metadata that the release gate accepts", () => {
    const release = recordPreflight({});
    expect(release.status, release.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(release.root, "release-preflight.json"), "utf8"))).toEqual(recorded);
    const none = recordPreflight(nothingToRelease);
    expect(none.status, none.stderr).toBe(0);
  });

  it.each<Record<string, string>>([
    { COMPATIBILITY_RESULT: "failure" }, { COMPATIBILITY_RESULT: "cancelled" },
    { COMPATIBILITY_RESULT: "skipped" }, { PREVIOUS_RELEASE_ID: "" }, { BUILD_RESULT: "failure" },
    { ...nothingToRelease, COMPATIBILITY_RESULT: "failure" }
  ])("records nothing after %j", (environment) => {
    const result = recordPreflight(environment);
    expect(result.status).not.toBe(0);
    expect(existsSync(join(result.root, "release-preflight.json"))).toBe(false);
  });

  const assetNames = [
    "Rion.Studio-mac.app.tar.gz", "Rion.Studio-mac.app.tar.gz.sig", "Rion.Studio-mac.dmg",
    "Rion.Studio-win.exe", "Rion.Studio-win.exe.sig", "Rion.Studio-source.tar.gz",
    "SHA256SUMS.txt", "latest.json"
  ];
  /** `present` assets are already on the draft; `remote` replaces what one download returns. */
  const uploadPrivateRelease = (present: string[], remote: Record<string, string> = {}) => {
    const release = (names: string[]) => JSON.stringify({
      tag_name: "v1.2.3",
      assets: names.map((name) => ({
        id: assetNames.indexOf(name) + 1, name, size: name.length, state: "uploaded",
        digest: `sha256:${createHash("sha256").update(name).digest("hex")}`
      }))
    });
    return runStep({
      environment: {
        RELEASE_ID: "9", SOURCE_CONTROL_REPOSITORY: "example/source", TAG: "v1.2.3", VERSION: "1.2.3"
      },
      files: {
        "before.json": release(present),
        "after.json": release(assetNames),
        ...Object.fromEntries(assetNames.flatMap((name, index) => [
          [`release-assets/${name}`, name], [`remote/${index + 1}`, remote[name] ?? name]
        ]))
      },
      script: runBlock(
        ".github/workflows/finalize-private-release.yml",
        "Verify and upload immutable private release assets from trusted control"
      ).replace("${{ needs.authorize-control-plane.outputs.control_sha }}", sourceRef),
      stubs: {
        gh: [
          'case "$*" in',
          '  "api repos/example/source/releases/9") if [[ -f uploads ]]; then cat after.json; else cat before.json; fi ;;',
          '  "release upload v1.2.3 "*" --repo example/source") echo "$*" >> uploads ;;',
          '  "api -H Accept: application/octet-stream repos/example/source/releases/assets/"*) cat "remote/${4##*/}" ;;',
          '  *) echo "unexpected gh call: $*" >&2; exit 64 ;;',
          "esac"
        ].join("\n"),
        git: `echo ${sourceRef}`,
        node: ":",
        // BSD wc pads its count, unlike the GNU one these jobs run with.
        wc: 'command -p wc "$@" | tr -d " "'
      }
    });
  };
  const uploads = (root: string) => {
    const path = join(root, "uploads");
    return existsSync(path) ? readFileSync(path, "utf8").trim().split("\n") : [];
  };

  it("uploads only the assets that an interrupted run left out", () => {
    const result = uploadPrivateRelease(assetNames.slice(0, 3));
    expect(result.status, result.stderr).toBe(0);
    expect(result.output).toMatch(/^asset_set_sha256=[0-9a-f]{64}\n$/u);
    expect(uploads(result.root)).toEqual([
      `release upload v1.2.3 ${assetNames.slice(3).map((name) => `release-assets/${name}`).join(" ")} --repo example/source`
    ]);
  });

  it.each([assetNames[0]!, assetNames[4]!, assetNames[7]!])(
    "rejects the whole upload when only %s reads back differently",
    (name) => {
      const result = uploadPrivateRelease([], { [name]: "x".repeat(name.length) });
      expect(result.status).not.toBe(0);
      expect(result.output).toBe("");
    }
  );

  it("uploads nothing beside an existing asset with other bytes", () => {
    const result = uploadPrivateRelease(assetNames.slice(0, 3), { [assetNames[1]!]: "other" });
    expect(result.status).not.toBe(0);
    expect(uploads(result.root)).toEqual([]);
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
