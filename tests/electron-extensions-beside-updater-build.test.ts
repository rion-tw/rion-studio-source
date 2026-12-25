import process from "node:process";

import { describe, expect, it, vi } from "vitest";

import {
  runConcurrentTask,
  verifyElectronExtensionsBesideUpdaterBuild,
  type ConcurrentTask
} from "../scripts/verifyElectronExtensionsBesideUpdaterBuild.mjs";

const EXTENSIONS = "scripts/verifyElectronExtensions.mjs";
const FIXTURES = "scripts/buildElectronUpdaterPreviousFixtures.mjs";

function script(task: ConcurrentTask) {
  return task.executable === "cargo" ? "cargo" : task.arguments[0]!;
}

describe("extension verification beside the updater builds", () => {
  it("runs the unchanged extension verification and builds exactly the probe binary", async () => {
    const tasks: ConcurrentTask[] = [];
    await verifyElectronExtensionsBesideUpdaterBuild({
      environment: { CARGO_INCREMENTAL: "0", PATH: "/bin", TAURI_SIGNING_PRIVATE_KEY_PATH: "/secret" },
      runTask: async (task) => { tasks.push(task); }
    });

    expect(tasks.map(script)).toEqual([EXTENSIONS, FIXTURES, "cargo"]);
    expect(tasks.map(({ background }) => background)).toEqual([false, true, true]);
    expect(tasks[2]!.arguments).toEqual([
      "test", "--locked", "--offline", "-p", "rion-updater", "--lib", "--no-run"
    ]);
    // The probe builds with this closed environment, so cargo sees the same build.
    expect(tasks[2]!.environment).toEqual({ PATH: "/bin" });
    expect(tasks[0]!.environment).not.toHaveProperty("TAURI_SIGNING_PRIVATE_KEY_PATH");
  });

  it("keeps the macOS probe alone and starts the builds after it, even when it fails", async () => {
    for (const fails of [false, true]) {
      const events: string[] = [];
      const run = verifyElectronExtensionsBesideUpdaterBuild({
        environment: {},
        platform: "darwin",
        runTask: async (task) => {
          events.push(`start ${script(task)}`);
          await new Promise((resolve) => setImmediate(resolve));
          events.push(`end ${script(task)}`);
          if (fails && script(task) === EXTENSIONS) throw new Error("Extension verification failed: 1.");
        }
      });
      await (fails ? expect(run).rejects.toThrow("Extension verification failed: 1.") : run);
      expect(events).toEqual([EXTENSIONS, FIXTURES, "cargo"].flatMap((name) => [`start ${name}`, `end ${name}`]));
    }
  });

  it("starts the Windows builds while the extension verification still runs", async () => {
    let finishExtensions!: () => void;
    const extensions = new Promise<void>((resolve) => { finishExtensions = resolve; });
    const runTask = vi.fn(async (task: ConcurrentTask) => {
      if (script(task) === EXTENSIONS) await extensions;
      if (script(task) === "cargo") finishExtensions();
    });
    await verifyElectronExtensionsBesideUpdaterBuild({ environment: {}, platform: "win32", runTask });
    expect(runTask).toHaveBeenCalledTimes(3);
  });

  it.each([EXTENSIONS, FIXTURES, "cargo"])("fails when only %s fails, after the others ended", async (failing) => {
    const ended: string[] = [];
    await expect(verifyElectronExtensionsBesideUpdaterBuild({
      environment: {},
      platform: "win32",
      runTask: async (task) => {
        if (script(task) === failing) throw new Error(`${task.label} failed: 1.`);
        await new Promise((resolve) => setImmediate(resolve));
        ended.push(script(task));
      }
    })).rejects.toThrow("failed: 1.");
    if (failing !== EXTENSIONS) expect(ended).toContain(EXTENSIONS);
    else expect(ended).toEqual([FIXTURES, "cargo"]);
  });

  it("reports a background task's output and its exit code", async () => {
    const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    try {
      const task = (source: string) => ({
        arguments: ["-e", source], background: true, environment: process.env,
        executable: process.execPath, label: "Example"
      });
      await runConcurrentTask(task("console.log('built'); console.error('warned')"));
      expect(write).toHaveBeenCalledWith(expect.stringMatching(/^Example:\n(?=[^]*built)(?=[^]*warned)/u));
      await expect(runConcurrentTask(task("process.exit(3)"))).rejects.toThrow("Example failed: 3.");
    } finally {
      write.mockRestore();
    }
  });
});
