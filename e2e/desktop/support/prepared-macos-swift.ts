import { isAbsolute, resolve } from "node:path";

/** The executable this run's launcher compiled before its first phase, if it did. */
export function preparedMacosSwiftHelper(name: string): string | undefined {
  const directory = process.env.RION_STUDIO_E2E_NATIVE_HELPER_DIR;
  if (!directory) return undefined;
  if (!isAbsolute(directory)) {
    throw new Error("Prepared macOS native helpers require their absolute run directory");
  }
  return resolve(directory, name);
}
