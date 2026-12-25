import { spawnPlatformCommand } from "./spawnPlatformCommand.mjs";

/**
 * The desktop E2E build runs every step of `build:electron`. No step reads
 * another step's output, so they overlap: the type check and the bundles use the
 * cores that Cargo leaves idle while it compiles the last crates in sequence.
 */
export const DESKTOP_E2E_BUILD_STEPS = Object.freeze([
  "typecheck",
  "build:electron:rust",
  "build:renderer"
]);

/** Resolves only after every step ended, and fails when any one of them failed. */
export async function runDesktopE2eBuildSteps({
  environment,
  repositoryRoot,
  platform = process.platform,
  spawnStep = spawnPlatformCommand
}) {
  const pnpm = platform === "win32" ? "pnpm.cmd" : "pnpm";
  const outcomes = await Promise.all(DESKTOP_E2E_BUILD_STEPS.map(step =>
    new Promise(resolveOutcome => {
      const child = spawnStep(pnpm, ["run", step], {
        cwd: repositoryRoot, env: environment, stdio: "inherit"
      });
      child.once("error", error => resolveOutcome(`${step} could not start: ${error.message}`));
      child.once("exit", (code, signal) => resolveOutcome(
        signal ? `${step} ended with signal ${signal}`
          : code === 0 ? undefined : `${step} exited with ${code}`
      ));
    })
  ));
  const failures = outcomes.filter(Boolean);
  if (failures.length > 0) {
    throw new Error(`Electron desktop E2E build failed: ${failures.join("; ")}`);
  }
}
