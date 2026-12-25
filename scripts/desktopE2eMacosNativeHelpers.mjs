import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";
import { promisify } from "node:util";

/** Every Swift helper that a journey runs, so none is compiled during a phase. */
export const DESKTOP_E2E_MACOS_NATIVE_HELPERS = Object.freeze([
  "macos-appkit-launcher-menu",
  "macos-appkit-menu",
  "macos-application-observation",
  "macos-divider-drag",
  "macos-divider-hit-test",
  "macos-focused-control",
  "macos-focused-window-key",
  "macos-input-source",
  "macos-launcher-activation",
  "macos-native-divider-geometry",
  "macos-native-file-panel",
  "macos-native-focus",
  "macos-native-quick-menu",
  "macos-native-window-close",
  "macos-native-window-controls",
  "macos-pointer-input",
  "workspace-pixels",
  "workspace-slot-ui",
  "workspace-window-resize"
]);

/**
 * Compiles every native helper once per run. Phases stay separate processes, so
 * without this each one recompiled the same sources before it could start. The
 * directory belongs to one run and is never reused, so a helper cannot be stale.
 */
export async function prepareDesktopE2eMacosNativeHelpers({
  directory,
  sourceDirectory,
  execute = promisify(execFile),
  // The build runs at the same time, and each compiler has its own time bound.
  parallelism = Math.max(1, availableParallelism() - 1)
}) {
  await mkdir(directory, { recursive: true });
  const pending = [...DESKTOP_E2E_MACOS_NATIVE_HELPERS];
  const compileNext = async () => {
    const name = pending.shift();
    if (!name) return;
    try {
      await execute("/usr/bin/xcrun", [
        "swiftc", resolve(sourceDirectory, `${name}.swift`), "-o", resolve(directory, name)
      ], { encoding: "utf8", timeout: 120_000 });
    } catch (cause) {
      throw new Error(`Desktop E2E native helper ${name} did not compile: ${
        String(cause?.stderr || cause?.message || cause).slice(-2_000)}`, { cause });
    }
    await compileNext();
  };
  await Promise.all(Array.from({ length: parallelism }, compileNext));
  return directory;
}
