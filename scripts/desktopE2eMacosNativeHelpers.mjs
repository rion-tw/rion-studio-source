import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";

/** Swift helpers whose journeys compile them before their first native action. */
export const DESKTOP_E2E_MACOS_NATIVE_HELPERS = Object.freeze([
  "macos-launcher-activation",
  "macos-native-focus",
  "macos-native-window-controls",
  "workspace-pixels",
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
  execute = promisify(execFile)
}) {
  await mkdir(directory, { recursive: true });
  await Promise.all(DESKTOP_E2E_MACOS_NATIVE_HELPERS.map(async (name) => {
    try {
      await execute("/usr/bin/xcrun", [
        "swiftc", resolve(sourceDirectory, `${name}.swift`), "-o", resolve(directory, name)
      ], { encoding: "utf8", timeout: 120_000 });
    } catch (cause) {
      throw new Error(`Desktop E2E native helper ${name} did not compile: ${
        String(cause?.stderr || cause?.message || cause).slice(-2_000)}`, { cause });
    }
  }));
  return directory;
}
