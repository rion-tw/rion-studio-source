export type ConcurrentTask = Readonly<{
  arguments: readonly string[];
  background: boolean;
  environment: Readonly<Record<string, string | undefined>>;
  executable: string;
  label: string;
}>;

export function verifyElectronExtensionsBesideUpdaterBuild(options?: Readonly<{
  environment?: Readonly<Record<string, string | undefined>>;
  platform?: NodeJS.Platform;
  runTask?: (task: ConcurrentTask) => Promise<void>;
}>): Promise<void>;

export function runConcurrentTask(task: ConcurrentTask): Promise<void>;
