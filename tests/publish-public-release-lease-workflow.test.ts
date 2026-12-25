import { assertBashSyntax } from "./helpers/bashSyntax";
import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

const PUBLISH_PATH = ".github/workflows/publish-public-release.yml";
const FINALIZE_PATH = ".github/workflows/finalize-private-release.yml";
const EXACT_ASSETS = [
  "Rion.Studio-mac.app.tar.gz",
  "Rion.Studio-mac.app.tar.gz.sig",
  "Rion.Studio-mac.dmg",
  "Rion.Studio-win.exe",
  "Rion.Studio-win.exe.sig",
  "Rion.Studio-source.tar.gz",
  "SHA256SUMS.txt",
  "latest.json"
];

describe("Electron durable public publisher", () => {
  it("accepts only the two protected-main reusable callers and trusted control SHA", async () => {
    const [publish, finalize] = await Promise.all([workflow(), finalizer()]);

    expect(publish).not.toContain("workflow_dispatch:\n    inputs:");
    for (const source of [publish, finalize]) {
      expect(source).toContain('test "${GITHUB_REPOSITORY}" = "${SOURCE_CONTROL_REPOSITORY}"');
      expect(source).toContain('test "${EVENT_REPOSITORY}" = "${SOURCE_CONTROL_REPOSITORY}"');
      expect(source).toContain('test "${EVENT_DEFAULT_BRANCH}" = "main"');
      expect(source).toContain('test "${GITHUB_REF}" = "refs/heads/main"');
      expect(source).toContain('test "${REF_PROTECTED}" = "true"');
      expect(source).toContain('test "${WORKFLOW_SHA}" = "${GITHUB_SHA}"');
      expect(source).toContain(".github/workflows/release.yml@refs/heads/main");
      expect(source).toContain(".github/workflows/resume-release.yml@refs/heads/main");
      expect(source).toContain("persist-credentials: false");
      expect(source).not.toContain("ref: ${{ inputs.tag }}");
      expect(source).not.toContain("Checkout release tag");
    }
    expect(publish).toContain("ref: ${{ github.sha }}");
    expect(finalize).toContain(
      "ref: ${{ needs.authorize-control-plane.outputs.control_sha }}"
    );
  });

  it("treats private release assets and notes as API-ID product data before the App key", async () => {
    const [source, finalize] = await Promise.all([workflow(), finalizer()]);
    const capture = step(
      source,
      "Capture the private release as immutable product data before public credentials"
    );
    const resolve = step(
      finalize,
      "Resolve the private release and tag only as immutable data"
    );
    const reverify = step(
      source,
      "Independently reverify the staged input before the App private key"
    );
    const token = source.indexOf("Create the narrow public repository writer token");

    for (const releaseLookup of [capture, resolve]) {
      expect(releaseLookup).toContain("releases?per_page=100");
      expect(releaseLookup).toContain("gh api --paginate --slurp");
      expect(releaseLookup).toContain("expected one private release for tag");
      expect(releaseLookup).not.toContain("releases/tags/${TAG}");
    }
    expect(capture).toContain('releases/${release_id}');
    expect(capture).toContain("releases/assets/${asset_id}");
    expect(capture).toContain("private-release-api.json");
    expect(capture).toContain("private-release-notes.md");
    expect(capture).toContain("stable-publication-input.json");
    expect(capture).toContain(`jq '.draft | type == "boolean"'`);
    expect(capture.match(/kind: "rion-electron-v23-publication-input"/gu)).toHaveLength(1);
    expect(capture).toContain("git archive --format=tar");
    expect(capture).not.toContain("git checkout");
    expect(source).not.toContain("gh release download");
    for (const asset of EXACT_ASSETS) expect(capture).toContain(asset);
    expect(reverify).toContain("--verify-checksums --require-electron");
    expect(reverify).toContain('import { isDeepStrictEqual } from "node:util"');
    expect(reverify).toContain(
      "isDeepStrictEqual(observed, receipt.documents)"
    );
    expect(reverify).not.toContain(
      "JSON.stringify(observed) !== JSON.stringify(receipt.documents)"
    );
    expect(source.indexOf(reverify)).toBeLessThan(token);
    // The job that holds the public writer token runs repository code only;
    // tests/ci-workflow-integrity.test.ts proves none of it imports a package.
    expect(source).not.toMatch(/pnpm\/action-setup|\bp?npm (?:ci|exec|install|run)\b/u);
    expect(source).not.toContain("electronProductionPublicationCli.mjs");
    expect(token).toBeGreaterThan(-1);
    expect(token).toBeGreaterThan(source.indexOf("stable-publication-input.json"));
    expect(resolve).toContain(
      'test "$(jq -r .draft private-release-api.json)" = "true"'
    );
  });

  it("stages all eight Electron assets and captures published legacy sources by exact inventory", async () => {
    const source = await workflow();
    const stage = step(
      source,
      "Stage and capture the exact Electron target and current latest"
    );

    for (const asset of EXACT_ASSETS) expect(stage).toContain(asset);
    expect(stage).toContain("--draft=false --latest=false");
    expect(stage).toContain('node scripts/publicReleaseAssetInventory.mjs "${api_file}" --allow-legacy');
    expect(stage).toContain('for name in "${release_asset_names[@]}"');
    expect(stage).toContain("releases/${release_id}");
    expect(stage).toContain("releases/assets/${asset_id}");
    expect(stage).toContain("releases?per_page=100");
    expect(stage).toContain("gh api --paginate --slurp");
    expect(stage).toContain("expected one public release for tag");
    expect(stage).not.toContain("releases/tags/${TAG}");
    expect(stage.match(/jq -j 'if \.body == null/gu)).toHaveLength(2);
    expect(stage).not.toContain("jq -r 'if .body == null");
    expect(stage).toContain("source-public-latest-snapshot.json");
    expect(stage).toContain("target-observed-snapshot.json");
    expect(stage).toContain("target-expected-latest-snapshot.json");
    expect(stage).toContain("derivePublishedReleaseExpectedLatestState");
    expect(stage).toContain("--verify-checksums --require-electron");
    expect(stage).not.toContain("--clobber");
  });

  it("makes an already-latest exact target an explicit no-lease idempotent path", async () => {
    const source = await workflow();
    const stage = step(
      source,
      "Stage and capture the exact Electron target and current latest"
    );
    const acquire = step(source, "Acquire the durable public-latest publication lease");
    const gate = step(source, "Require a terminal exact public latest result");

    expect(stage).toContain('if test "${latest_id}" = "${target_id}"; then');
    expect(stage).toContain("mode=idempotent-already-latest");
    expect(stage).toContain("target-current-latest-snapshot.json");
    expect(acquire).toContain("if: steps.stage.outputs.mode == 'latest-mutation'");
    expect(gate).toContain('if test "${MODE}" = "idempotent-already-latest"; then');
    expect(gate).toContain('test "${RELEASE_STEP_OUTCOME}" = "skipped"');
  });

  it("holds the remote lease around one closed latest mutation and releases only safe pairs", async () => {
    const source = await workflow();
    const acquire = step(source, "Acquire the durable public-latest publication lease");
    const mutation = step(
      source,
      "Re-read the exact source, observe the held lease, and submit latest mutation"
    );
    const readback = step(
      source,
      "Always capture and classify a fresh public latest readback"
    );
    const release = step(
      source,
      "Release the lease only for a safe acknowledgement and exact readback"
    );

    expect(acquire.match(/randomUUID\(\)/gu)).toHaveLength(2);
    expect(acquire).toContain("electronProductionPublicLatestLeaseRemoteCli.mjs acquire");
    expect(acquire).toContain("--purpose electron-v23-publication");
    expect(acquire).toContain(
      "--holder-workflow .github/workflows/publish-public-release.yml"
    );
    expect(mutation).toContain("electronProductionPublicLatestLeaseRemoteCli.mjs observe");
    expect(mutation).toContain("gh api --method PATCH --include");
    expect(mutation).toContain("-f make_latest=true");
    expect(mutation.indexOf(".mjs observe")).toBeLessThan(
      mutation.indexOf("gh api --method PATCH")
    );
    expect(mutation).toContain("acknowledgement=confirmed");
    expect(mutation).toContain("acknowledgement=rejected");
    expect(mutation).toContain("acknowledgement=unknown");
    expect(readback).toContain("if: ${{ always()");
    expect(readback).toContain("classifyElectronProductionPublicLatestSnapshot");
    expect(release).toContain("acknowledgement == 'confirmed'");
    expect(release).toContain("classification == 'target'");
    expect(release).toContain("acknowledgement == 'rejected'");
    expect(release).toContain("classification == 'source'");
    expect(release.indexOf(".mjs observe")).toBeLessThan(
      release.indexOf(".mjs release")
    );
    for (const block of [acquire, mutation, release]) {
      expect(block).not.toMatch(/\b(?:retry|sleep)\b/iu);
    }
  });

  it("uses trusted main code for released-source documents and keeps evidence token-free", async () => {
    const source = await workflow();
    const docs = step(
      source,
      "Synchronize public documentation using trusted main control code"
    );

    expect(docs).toContain('test "$(git rev-parse HEAD)" = "${GITHUB_SHA}"');
    expect(docs).toContain("synchronizePublicDocuments");
    expect(docs).toContain("stable-publication-input/release-docs");
    expect(source).toContain("stable-publication-evidence");
    expect(source).not.toMatch(/stable-publication-evidence.*(?:GH_TOKEN|private-key)/iu);
  });

  it("keeps private upload and terminal finalization on trusted main control", async () => {
    const [source, publisher] = await Promise.all([finalizer(), workflow()]);
    const authorize = job(
      source,
      "authorize-control-plane",
      "verify-and-upload-private-release"
    );
    const upload = job(source, "verify-and-upload-private-release", "publish-public-release");
    const publish = job(source, "publish-public-release", "finalize-private-release");
    const terminal = job(source, "finalize-private-release");

    expect(source).toContain("permissions:\n  contents: read");
    expect(authorize).not.toContain("contents: write");
    for (const credentialJob of [upload, terminal]) {
      expect(credentialJob).toContain("permissions:\n      contents: write");
      expect(credentialJob).toContain(
        "ref: ${{ needs.authorize-control-plane.outputs.control_sha }}"
      );
      expect(credentialJob).not.toContain("ref: ${{ inputs.tag }}");
    }
    expect(publish).toContain("permissions:\n      # Push access is required");
    expect(publish).toContain("contents: write");
    expect(publisher).toContain(
      "permissions:\n  # GitHub exposes draft releases only to tokens with push access"
    );
    expect(publisher).toContain("contents: write");
    expect(publisher).toContain("Create the narrow public repository writer token");
    expect(upload).toContain("releases/assets/${asset_id}");
    expect(upload).toContain("--verify-checksums --require-electron");
    expect(upload).not.toContain("gh release download");
    expect(terminal).toContain("releases/${RELEASE_ID}");
    expect(terminal).toContain("-F draft=false -f make_latest=false");
  });

  it("accepts a parallel transfer only through its own exit status", async () => {
    const sources = await Promise.all([workflow(), finalizer()]);
    const definition = [
      "wait_for_transfers() {",
      "  local failed=0 pid",
      '  for pid in "$@"; do wait "${pid}" || failed=1; done',
      '  test "${failed}" = "0"',
      "}"
    ].map((line) => `          ${line}\n`).join("");
    for (const source of sources) {
      const programs = bashPrograms(source).filter((program) => program.includes("wait_for_transfers"));
      expect(programs.length).toBeGreaterThan(0);
      expect(source.split(definition)).toHaveLength(programs.length + 1);
      for (const program of programs) {
        // Every background job hands its process ID to a later wait.
        const launches = program.match(/ &$/gmu) ?? [];
        const recorded = [...program.matchAll(/^ *([a-z]+)="\$\{\1\} \$!"$/gmu)];
        expect(launches.length).toBeGreaterThan(0);
        expect(recorded).toHaveLength(launches.length);
        for (const [, list] of recorded) expect(program).toContain(`wait_for_transfers \${${list}}\n`);
      }
    }
  });

  it("writes release snapshots one at a time, after every parallel fetch has passed", async () => {
    // The writer rejects an evidence directory that something else changes.
    const source = await workflow();
    const logicalLines = source.replaceAll("\\\n", " ").split("\n");
    const calls = logicalLines.filter((line) =>
      /^ *(?:snapshot_fetched_release|node scripts\/publicReleaseSnapshotCli\.mjs) /u.test(line));
    expect(calls).toHaveLength(5);
    for (const call of calls) expect(call.trimEnd()).not.toMatch(/&$/u);
    const fetch = source.slice(
      source.indexOf("fetch_release_by_id() {"),
      source.indexOf("snapshot_fetched_release() {")
    );
    expect(fetch).toContain("download_release_assets_by_id");
    expect(fetch).not.toContain("publicReleaseSnapshotCli");
    const waited = source.indexOf("wait_for_transfers ${fetches}");
    expect(waited).toBeGreaterThan(0);
    expect(source.indexOf('snapshot_fetched_release \\', waited)).toBeGreaterThan(waited);
    expect(source.slice(source.indexOf('fetches=""'), waited)).not.toContain("snapshot_fetched_release");
  });

  it("keeps every embedded Bash program syntactically valid", async () => {
    for (const source of await Promise.all([workflow(), finalizer()])) {
      const scripts = bashPrograms(source);
      expect(scripts.length).toBeGreaterThanOrEqual(5);
      expect(() => assertBashSyntax(scripts, process.platform)).not.toThrow();
    }
  });
});

function workflow() {
  return readFile(PUBLISH_PATH, "utf8");
}

function finalizer() {
  return readFile(FINALIZE_PATH, "utf8");
}

function step(source: string, name: string) {
  const start = source.indexOf(`      - name: ${name}`);
  if (start < 0) throw new Error(`Missing workflow step ${name}.`);
  const next = source.indexOf("\n      - name:", start + 1);
  return source.slice(start, next < 0 ? source.length : next);
}

function job(source: string, name: string, nextName?: string) {
  const start = source.indexOf(`  ${name}:`);
  if (start < 0) throw new Error(`Missing workflow job ${name}.`);
  const next = nextName === undefined ? -1 : source.indexOf(`\n  ${nextName}:`, start + 1);
  return source.slice(start, next < 0 ? source.length : next);
}

function bashPrograms(source: string) {
  const lines = source.split("\n");
  const programs: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index] !== "        run: |") continue;
    const body: string[] = [];
    for (index += 1; index < lines.length; index += 1) {
      const line = lines[index] ?? "";
      if (line !== "" && !line.startsWith("          ")) {
        index -= 1;
        break;
      }
      body.push(line.startsWith("          ") ? line.slice(10) : line);
    }
    programs.push(`${body.join("\n")}\n`);
  }
  return programs;
}
