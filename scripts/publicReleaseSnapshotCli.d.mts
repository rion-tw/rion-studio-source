import type {
  ElectronProductionPublicLatestSnapshot
} from "./electronProductionPublicLatestSnapshot.mjs";

export function runPublicReleaseSnapshotCli(
  argumentsList?: readonly string[]
): Promise<Readonly<{
  file: Readonly<{ bytes: number; sha256: string }>;
  snapshot: ElectronProductionPublicLatestSnapshot;
}>>;
