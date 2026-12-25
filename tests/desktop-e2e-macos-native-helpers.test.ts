import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { preparedMacosSwiftHelper } from "../e2e/desktop/support/prepared-macos-swift";
import {
  DESKTOP_E2E_MACOS_NATIVE_HELPERS,
  prepareDesktopE2eMacosNativeHelpers
} from "../scripts/desktopE2eMacosNativeHelpers.mjs";

const sourceDirectory = resolve("e2e/desktop/support");
const directories: string[] = [];

async function runDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "rion-native-helpers-"));
  directories.push(directory);
  return directory;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe("run-scoped macOS native helpers", () => {
  it("compiles every checked-in helper exactly once for the run", async () => {
    const directory = await runDirectory();
    const execute = vi.fn(async (_file: string, _args: readonly string[]) => ({ stdout: "", stderr: "" }));
    await expect(prepareDesktopE2eMacosNativeHelpers({ directory, sourceDirectory, execute }))
      .resolves.toBe(directory);
    expect(execute.mock.calls.map(call => call.slice(0, 2))).toEqual(
      DESKTOP_E2E_MACOS_NATIVE_HELPERS.map(name => ["/usr/bin/xcrun", [
        "swiftc", resolve(sourceDirectory, `${name}.swift`), "-o", resolve(directory, name)
      ]])
    );
    const sources = (await readdir(sourceDirectory)).filter(file => file.endsWith(".swift"));
    expect(DESKTOP_E2E_MACOS_NATIVE_HELPERS.map(name => `${name}.swift`)).toEqual(sources.sort());
  });

  it("leaves no journey that interprets Swift on every call", async () => {
    const journeys = (await readdir("e2e/desktop", { recursive: true }))
      .filter(file => file.endsWith(".ts"));
    const interpreted = await Promise.all(journeys.map(async file =>
      /["']swift["'],|bin\/swift["']/u.test(await readFile(resolve("e2e/desktop", file), "utf8")) ? [file] : []
    ));
    // The upload fallback for an incomplete AppKit accessibility tree almost never runs.
    expect(interpreted.flat()).toEqual([join("support", "native-file-upload.ts")]);
  });

  it("bounds the compilers that run beside the build", async () => {
    let running = 0;
    let peak = 0;
    const execute = vi.fn(async () => {
      peak = Math.max(peak, ++running);
      await new Promise(setImmediate);
      running -= 1;
    });
    await prepareDesktopE2eMacosNativeHelpers({
      directory: await runDirectory(), sourceDirectory, execute, parallelism: 2
    });
    expect(execute).toHaveBeenCalledTimes(DESKTOP_E2E_MACOS_NATIVE_HELPERS.length);
    expect(peak).toBe(2);
  });

  it("fails the run with compiler evidence instead of starting a phase", async () => {
    const cause = Object.assign(new Error("compiler stopped"), { stderr: "SDK compilation interrupted" });
    const execute = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args.some(argument => argument.endsWith("workspace-pixels.swift"))) throw cause;
      return { stdout: "", stderr: "" };
    });
    await expect(prepareDesktopE2eMacosNativeHelpers({
      directory: await runDirectory(), sourceDirectory, execute
    })).rejects.toMatchObject({
      cause, message: expect.stringMatching(/workspace-pixels did not compile: SDK compilation interrupted/u)
    });
  });

  it("resolves a prepared helper only from this run's absolute directory", () => {
    vi.stubEnv("RION_STUDIO_E2E_NATIVE_HELPER_DIR", "");
    expect(preparedMacosSwiftHelper("workspace-pixels")).toBeUndefined();
    vi.stubEnv("RION_STUDIO_E2E_NATIVE_HELPER_DIR", resolve("run-helpers"));
    expect(preparedMacosSwiftHelper("workspace-pixels")).toBe(resolve("run-helpers", "workspace-pixels"));
    vi.stubEnv("RION_STUDIO_E2E_NATIVE_HELPER_DIR", "relative-run");
    expect(() => preparedMacosSwiftHelper("workspace-pixels")).toThrow("absolute run directory");
  });
});
