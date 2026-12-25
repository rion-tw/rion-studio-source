import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runNativeProbe } from './nativeProbeProcess.mjs';

if (!['darwin', 'win32'].includes(process.platform)) throw new Error('DNR allocation verification requires a native desktop host.');
const executable = process.env.RION_EXTENSION_PROBE_EXECUTABLE ?? createRequire(import.meta.url)('electron');
const root = await mkdtemp(join(tmpdir(), 'rion-dnr-allocation-'));
try {
  for (const phase of ['seed', 'restart']) {
    const output = await runNativeProbe({
      entry: fileURLToPath(new URL('./electronExtensionRulesetAllocationProbe.cjs', import.meta.url)),
      env: { RION_DNR_ALLOCATION_PROBE_ROOT: root, RION_DNR_ALLOCATION_PROBE_PHASE: phase },
      executable,
      label: `Native DNR allocation ${phase}`
    });
    if (!output.includes(`"phase":"${phase}"`)) {
      throw new Error(`Native DNR allocation ${phase} probe omitted completion evidence.`);
    }
  }
} finally { await rm(root, { recursive: true, force: true }); }
