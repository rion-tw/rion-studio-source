import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import {
  createElectronProductionPublicLatestSnapshot,
  writeElectronProductionPublicLatestSnapshot
} from "./electronProductionPublicLatestSnapshot.mjs";
import { readCanonicalJsonFile } from "./electronUpdaterCompatibilityReceiptIo.mjs";

const MAX_RELEASE_METADATA_BYTES = 1024 * 1024;

/**
 * Snapshots one published release. It imports no npm package, so the job that
 * holds the public writer token needs no dependency installation.
 */
export async function runPublicReleaseSnapshotCli(argumentsList = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: [...argumentsList],
    options: {
      "asset-directory": { type: "string" },
      output: { type: "string" },
      "release-json": { type: "string" }
    }
  });
  const required = (name) => {
    const value = values[name]?.trim();
    if (!value) throw new Error(`--${name} is required.`);
    return value;
  };
  const assetDirectory = required("asset-directory");
  const outputPath = required("output");
  const { value: release } = await readCanonicalJsonFile(
    required("release-json"),
    MAX_RELEASE_METADATA_BYTES,
    "public release metadata"
  );
  return writeElectronProductionPublicLatestSnapshot({
    outputPath,
    snapshot: await createElectronProductionPublicLatestSnapshot({
      assetDirectory,
      candidateReceiptPath: null,
      candidateReceiptSha256: null,
      release
    })
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  runPublicReleaseSnapshotCli().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
