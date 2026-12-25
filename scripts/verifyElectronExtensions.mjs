import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { classifyElectronDevOutput } from "./diagnoseElectronDevOutput.mjs";
import { runNativeProbe } from "./nativeProbeProcess.mjs";

if (!["darwin", "win32"].includes(process.platform)) throw new Error("Extensions verification requires macOS or Windows");
const require = createRequire(import.meta.url);
const executable = process.env.RION_EXTENSION_PROBE_EXECUTABLE ?? require("electron");
const root = await mkdtemp(join(tmpdir(), "rion-extensions-native-"));
try {
  for (const phase of ["seed", "restart"]) {
    await runNativeProbe({
      entry: fileURLToPath(new URL("./electronExtensionsProbe.cjs", import.meta.url)),
      env: { RION_EXTENSIONS_PROBE_DIR: root, RION_EXTENSIONS_PROBE_PHASE: phase },
      executable,
      label: `Extension ${phase}`
    });
  }
  const compatibilityMain = join(root, "electron-extension-compatibility-probe.cjs");
  await build({
    bundle: true,
    entryPoints: [fileURLToPath(new URL("./electronExtensionCompatibilityProbe.ts", import.meta.url))],
    external: ["electron"],
    format: "cjs",
    logLevel: "silent",
    outfile: compatibilityMain,
    platform: "node",
    target: "node24"
  });
  for (const workerType of ["classic", "module"]) {
    const compatibilityOutput = await runNativeProbe({
      entry: compatibilityMain,
      env: {
        RION_EXTENSION_COMPAT_WORKER_TYPE: workerType,
        RION_EXTENSION_COMPAT_PRELOAD: fileURLToPath(new URL("../out/preload/extensionCompat.cjs", import.meta.url)),
        RION_EXTENSION_COMPAT_PROBE_DIR: root,
        RION_EXTENSION_COMPAT_SIGNING_KEY: fileURLToPath(new URL(
          "../crates/rion-core/src/extensions/test-signing-key.json",
          import.meta.url
        ))
      },
      executable,
      label: `Extension compatibility ${workerType}`
    });
    const completion = compatibilityOutput.split("\n")
      .find(line => line.startsWith("RION_EXTENSION_COMPAT_PROBE="));
    if (!completion || JSON.parse(completion.slice("RION_EXTENSION_COMPAT_PROBE=".length)).workerType !== workerType) {
      throw new Error(`Extension compatibility ${workerType} probe omitted completion evidence.`);
    }
    if (compatibilityOutput.includes("Error occurred in handler for 'crx-msg'")) {
      throw new Error("Handled extension API errors escaped through the native IPC handler.");
    }
    const diagnosis = classifyElectronDevOutput(compatibilityOutput);
    const serviceWorkerFailure = diagnosis.findings.find((finding) =>
      finding.id === "extension-service-worker-registration-failed" ||
      finding.id === "extension-service-worker-runtime-error"
    );
    if (serviceWorkerFailure) {
      throw new Error(`Extension compatibility probe retained ${serviceWorkerFailure.id}.`);
    }
  }
  const bootstrapMain = join(root, "electron-extension-bootstrap-probe.cjs");
  await build({
    bundle: true,
    entryPoints: [fileURLToPath(new URL("./electronExtensionBootstrapProbe.ts", import.meta.url))],
    external: ["electron"], format: "cjs", logLevel: "silent",
    outfile: bootstrapMain, platform: "node", target: "node24"
  });
  for (const phase of ["seed", "restart"]) {
    const bootstrapOutput = await runNativeProbe({
      entry: bootstrapMain,
      env: {
        RION_EXTENSION_BOOTSTRAP_PROBE_DIR: root,
        RION_EXTENSION_BOOTSTRAP_PROBE_PHASE: phase,
        RION_EXTENSION_COMPAT_PRELOAD: fileURLToPath(new URL("../out/preload/extensionCompat.cjs", import.meta.url))
      },
      executable,
      label: `Extension bootstrap ${phase}`
    });
    for (const kind of ["failure", "success"]) {
      if (!bootstrapOutput.includes(`"phase":"${phase}","kind":"${kind}"`)) {
        throw new Error(`Bootstrap probe omitted ${phase}/${kind} completion evidence`);
      }
    }
  }

} finally { await rm(root, { recursive: true, force: true }); }

await import("./verifyElectronExtensionFiltering.mjs");
