import type { ProcessUsage, ResourceUsageSnapshot } from "../../shared/desktopCompanion";

interface ProcessMetric {
  readonly pid: number;
  readonly type: string;
  readonly cpu: { readonly percentCPUUsage: number };
  readonly memory: { readonly privateBytes?: number; readonly workingSetSize: number };
}

export interface RolePageProcesses {
  readonly roleId: string;
  readonly processIds: ReadonlySet<number>;
}

const KIB = 1024;

function usage(metrics: readonly ProcessMetric[]): ProcessUsage {
  return {
    cpuPercent: metrics.reduce((sum, metric) => sum + metric.cpu.percentCPUUsage, 0),
    memoryBytes: metrics.reduce(
      (sum, metric) => sum + (metric.memory.privateBytes ?? metric.memory.workingSetSize) * KIB, 0)
  };
}

/** Each role owns its browser session, so no page process serves two roles. */
export function resourceUsageSnapshot(
  metrics: readonly ProcessMetric[],
  roles: readonly RolePageProcesses[]
): ResourceUsageSnapshot {
  return {
    roles: roles.map(({ processIds, roleId }) => ({
      roleId,
      ...usage(metrics.filter((metric) => processIds.has(metric.pid)))
    })),
    graphics: usage(metrics.filter((metric) => metric.type === "GPU")),
    total: usage(metrics)
  };
}
