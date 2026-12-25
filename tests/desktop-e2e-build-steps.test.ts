import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";

import { describe, expect, it, vi } from "vitest";

import { DESKTOP_E2E_BUILD_STEPS, runDesktopE2eBuildSteps } from "../scripts/desktopE2eBuildSteps.mjs";

const environment = { RION_STUDIO_DESKTOP_E2E_BUILD: "1" };

function spawnedSteps() {
  const children = new Map<string, EventEmitter>();
  const spawnStep = vi.fn((_executable: string, args: readonly string[]) => {
    const child = new EventEmitter();
    children.set(args[1]!, child);
    return child as never;
  });
  return { children, spawnStep };
}

describe("desktop E2E build steps", () => {
  it("runs every command of the product build", async () => {
    const { scripts } = JSON.parse(await readFile("package.json", "utf8")) as {
      scripts: Record<string, string>;
    };
    const commands = (script: string) => scripts[script]!.split(" && ");
    const steps = DESKTOP_E2E_BUILD_STEPS.flatMap(step =>
      step === "build:renderer" ? commands(step) : [`pnpm run ${step}`]
    );
    expect(steps).toEqual(commands("build:electron"));
  });

  it.each([["darwin", "pnpm"], ["win32", "pnpm.cmd"]] as const)(
    "overlaps the steps on %s and waits for every one", async (platform, pnpm) => {
      const { children, spawnStep } = spawnedSteps();
      let settled = false;
      const build = runDesktopE2eBuildSteps({
        environment, repositoryRoot: "/repository", platform, spawnStep
      }).then(() => { settled = true; });
      expect(spawnStep.mock.calls).toEqual(DESKTOP_E2E_BUILD_STEPS.map(step => [
        pnpm, ["run", step], { cwd: "/repository", env: environment, stdio: "inherit" }
      ]));
      children.get("build:renderer")!.emit("exit", 0, null);
      children.get("typecheck")!.emit("exit", 0, null);
      await new Promise(setImmediate);
      expect(settled).toBe(false);
      children.get("build:electron:rust")!.emit("exit", 0, null);
      await build;
      expect(settled).toBe(true);
    }
  );

  it("names every failed step and never reports a partial build", async () => {
    const { children, spawnStep } = spawnedSteps();
    const build = runDesktopE2eBuildSteps({
      environment, repositoryRoot: "/repository", platform: "darwin", spawnStep
    });
    children.get("typecheck")!.emit("exit", 2, null);
    children.get("build:electron:rust")!.emit("exit", null, "SIGKILL");
    children.get("build:renderer")!.emit("error", new Error("ENOENT"));
    await expect(build).rejects.toThrow(
      "typecheck exited with 2; build:electron:rust ended with signal SIGKILL; " +
      "build:renderer could not start: ENOENT"
    );
  });
});
