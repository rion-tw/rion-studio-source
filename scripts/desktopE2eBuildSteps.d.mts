import type { ChildProcess, SpawnOptions } from "node:child_process";

export const DESKTOP_E2E_BUILD_STEPS: readonly string[];

export function runDesktopE2eBuildSteps(input: Readonly<{
  environment: NodeJS.ProcessEnv;
  repositoryRoot: string;
  platform?: NodeJS.Platform;
  spawnStep?: (
    executable: string,
    args: readonly string[],
    options: SpawnOptions
  ) => Pick<ChildProcess, "once">;
}>): Promise<void>;
