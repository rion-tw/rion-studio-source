import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";

import { preparedMacosSwiftHelper } from "./prepared-macos-swift";

export type CompiledMacosSwiftHelper =
  | "macos-appkit-launcher-menu"
  | "macos-appkit-menu"
  | "macos-application-observation"
  | "macos-divider-drag"
  | "macos-divider-hit-test"
  | "macos-focused-control"
  | "macos-focused-window-key"
  | "macos-input-source"
  | "macos-native-divider-geometry"
  | "macos-native-file-panel"
  | "macos-native-quick-menu"
  | "macos-native-window-close"
  | "macos-native-window-controls"
  | "macos-pointer-input"
  | "workspace-pixels"
  | "workspace-slot-ui"
  | "workspace-window-resize";

const executables = new Map<string, Promise<string>>();
async function execute(stage: string, file: string, args: readonly string[], timeout: number): Promise<string> {
  const started = Date.now();
  try {
    return (await promisify(execFile)(file, [...args], { timeout })).stdout;
  } catch (cause) {
    const error = cause as Error & { code?: string | number; signal?: string; killed?: boolean; stderr?: string };
    throw new Error(`${stage} failed after ${Date.now() - started}ms ` +
      `(code=${error.code ?? "unknown"}, signal=${error.signal ?? "none"}, killed=${error.killed ?? false}): ` +
      (error.stderr || error.message), { cause });
  }
}

/** Compile each native evidence/input helper at most once per isolated E2E phase. */
export function compiledMacosSwiftExecutable(name: CompiledMacosSwiftHelper): Promise<string> {
  let executable = executables.get(name);
  if (!executable) {
    const prepared = preparedMacosSwiftHelper(name);
    executable = prepared ? Promise.resolve(prepared) : (async () => {
      const path = resolve(process.env.RION_STUDIO_E2E_ARTIFACT_DIR!, name);
      // Cold SDK/module compilation has its own failure bound. Native input and
      // observation keep their shorter bound and exact ownership checks.
      await execute(`Compile ${name}`, "/usr/bin/xcrun",
        ["swiftc", resolve(import.meta.dirname, `${name}.swift`), "-o", path], 120_000);
      return path;
    })();
    executables.set(name, executable);
  }
  return executable;
}

export async function runCompiledMacosSwift(
  name: CompiledMacosSwiftHelper,
  args: readonly string[],
  timeout: number
): Promise<string> {
  return execute(`Run ${name}`, await compiledMacosSwiftExecutable(name), args, timeout);
}
