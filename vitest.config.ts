import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { defineConfig, defaultExclude } from "vitest/config";

// Every file here starts PowerShell, C# compilers, or process trees on Windows.
// tests/vitest-suite-topology.test.ts fails when a Windows-only file is missing.
export const windowsNativeProcessTests = [
  "tests/electron-updater-windows-process-terminal.test.ts",
  "tests/electron-updater-windows-termination-event.test.ts",
  "tests/encoded-powershell-native.test.ts",
  "tests/packaged-electron-windows-close.test.ts",
  "tests/packaged-electron-windows-foreground.test.ts",
  "tests/packaged-electron-windows-main-window.test.ts",
  "tests/windows-inline-powershell.test.ts",
  "tests/windows-job-process-diagnostics.test.ts"
];

// Two isolated workers keep the external processes of those files within the
// hosted-runner Job/memory envelope without changing test authority. They run as
// their own group before the rest, so nothing else competes with them; the other
// files start no such processes and use one worker per remaining core.
export function windowsProjects(parallelism = availableParallelism()) {
  return [
    {
      extends: true as const,
      test: {
        name: "windows-native-process",
        include: windowsNativeProcessTests,
        maxWorkers: 2,
        sequence: { groupOrder: 0 }
      }
    },
    {
      extends: true as const,
      test: {
        name: "portable",
        exclude: windowsNativeProcessTests,
        maxWorkers: Math.max(2, parallelism - 1),
        sequence: { groupOrder: 1 }
      }
    }
  ];
}

export default defineConfig({
  test: {
    // Vitest does not read .gitignore. Without these, a nested git worktree under
    // .claude/ is collected as a second full copy of the suite, and build outputs
    // are scanned for tests. Measured: 1040 files / 9140 tests before, 520 / 4570 after.
    exclude: [
      ...defaultExclude,
      "**/.claude/**",
      "**/out/**",
      "**/release/**",
      "**/target/**",
      "**/.desktop-e2e-artifacts/**"
    ],
    // Worker threads start faster than forked processes here. Per-file isolation
    // stays on: tests/renderer-visual-foundation.test.tsx depends on a fresh jsdom
    // global per file and fails without it.
    pool: "threads",
    // Every file gets a fresh worker, so each one compiles Vitest, jsdom, React and
    // the icon set again. V8's on-disk code cache keeps that work after the first.
    execArgv: ["--require", fileURLToPath(new URL("./tests/support/workerCompileCache.cjs", import.meta.url))],
    setupFiles: ["./tests/support/waitForPolling.ts"],
    ...(process.platform === "win32" ? { projects: windowsProjects() } : {}),
    // Measured on an idle 4-core Windows host: the slowest honest tests take
    // 5.7-7.3s (macro editor, macro mind map, promotion readiness), so a 10s budget
    // left 1.37x headroom. Wall time here is decided by contention rather than by the
    // work: one promotion-readiness test measured 1.0s, 1.0s and 3.8s across idle full
    // runs, then exceeded 10s as soon as two more CPU-bound threads shared the machine,
    // which is what made the suite report different failures on every run. 30s keeps
    // the net that catches a hung test while letting the assertion decide the outcome.
    testTimeout: 30_000,
    css: {
      include: /src\/shared\/browser-overlay\/macroOverlay\.css/
    }
  }
});
