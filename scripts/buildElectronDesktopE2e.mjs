import { access } from "node:fs/promises";
import { resolve } from "node:path";

import { runDesktopE2eBuildSteps } from "./desktopE2eBuildSteps.mjs";

if (!new Set(["darwin", "win32"]).has(process.platform)) {
  throw new Error(`Electron desktop E2E does not support ${process.platform}`);
}

const root = resolve(import.meta.dirname, "..");
const entryPoint = resolve(root, "out/main/index.js");
const nativeAddon = resolve(
  root,
  "build/native",
  `${process.platform}-${process.arch}`,
  "rion-core.node"
);
await runDesktopE2eBuildSteps({
  environment: { ...process.env, RION_STUDIO_DESKTOP_E2E_BUILD: "1" },
  repositoryRoot: root
});
await access(entryPoint);
await access(nativeAddon);
process.stdout.write(`${entryPoint}\n`);
