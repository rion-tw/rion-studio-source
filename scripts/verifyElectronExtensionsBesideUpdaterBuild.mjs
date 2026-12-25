import { spawn } from "node:child_process";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { UPDATER_PROBE_CARGO_ARGUMENTS } from "./runElectronUpdaterTransactionProbe.mjs";
import {
  createUpdaterProbeRuntimeEnvironment,
  sanitizeUpdaterRuntimeEnvironment
} from "./runtimeEnvironmentPolicy.mjs";

/**
 * The extension probe spends a minute in Chromium's own service worker idle
 * timer. The updater fixtures and the updater probe binary need no window or
 * input, so they are built during that wait, at a priority that leaves the probe
 * its processor. Every task runs to its end and any failure fails the whole step.
 *
 * The hosted macOS machine has three processors. A Rust build beside the probe
 * pushed it past its own deadline there, so on macOS the builds follow it.
 */
export async function verifyElectronExtensionsBesideUpdaterBuild({
  environment = process.env,
  platform = process.platform,
  runTask = runConcurrentTask
} = {}) {
  const beside = async () => {
    await runTask({
      arguments: ["scripts/buildElectronUpdaterPreviousFixtures.mjs"],
      background: true,
      environment,
      executable: process.execPath,
      label: "Previous-version updater fixtures"
    });
    await runTask({
      // The probe repeats this build with the same environment and finds it done.
      arguments: [...UPDATER_PROBE_CARGO_ARGUMENTS, "--no-run"],
      background: true,
      environment: createUpdaterProbeRuntimeEnvironment(environment),
      executable: "cargo",
      label: "Updater transaction probe build"
    });
  };
  const extensions = runTask({
    arguments: ["scripts/verifyElectronExtensions.mjs"],
    background: false,
    environment: sanitizeUpdaterRuntimeEnvironment(environment),
    executable: process.execPath,
    label: "Extension verification"
  });
  const outcomes = await Promise.allSettled([
    extensions,
    platform === "darwin" ? extensions.then(beside, beside) : beside()
  ]);
  const failures = outcomes.flatMap((outcome) =>
    outcome.status === "rejected" ? [outcome.reason] : []);
  if (failures.length > 0) {
    throw new AggregateError(
      failures,
      failures.map((failure) => failure instanceof Error ? failure.message : String(failure)).join("\n")
    );
  }
}

export async function runConcurrentTask({
  arguments: argumentsList,
  background,
  environment,
  executable,
  label
}) {
  const child = spawn(executable, argumentsList, {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: environment,
    stdio: background ? ["ignore", "pipe", "pipe"] : "inherit",
    windowsHide: true
  });
  const output = [];
  if (background) {
    child.once("spawn", () => {
      try {
        // Children inherit this priority on both platforms. Only a privileged
        // process may raise it again, so an already lower one stays.
        os.setPriority(child.pid, Math.max(
          os.getPriority(child.pid),
          os.constants.priority.PRIORITY_BELOW_NORMAL
        ));
      } catch (error) {
        // A task that already ended needs no priority; its exit code decides.
        if (error?.info?.code !== "ESRCH") throw error;
      }
    });
    // One block per task keeps the two logs readable.
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => output.push(chunk));
    }
  }
  const [code, signal] = await once(child, "close");
  if (background) process.stdout.write(`${label}:\n${Buffer.concat(output).toString("utf8")}\n`);
  if (code !== 0) throw new Error(`${label} failed: ${signal ?? code}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await verifyElectronExtensionsBesideUpdaterBuild();
}
