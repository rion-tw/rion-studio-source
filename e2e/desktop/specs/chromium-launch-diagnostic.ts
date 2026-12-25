import { $ } from "@wdio/globals";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import type { GameWindow, Role } from "../../../src/shared/types";
import { electronDesktopE2eGameWindowRuntime, electronDesktopE2eProbe } from "../support/electron-driver";
import { runtimeTabShellErrors } from "../support/native-runtime-tabs";
import { rendererCall } from "../support/renderer-bridge";

const launchDiagnostics: unknown[] = [];

/** Records the state around one visible launch, only to explain a later failure. */
export async function captureLaunchDiagnostic(
  stage: string,
  role: Role,
  gameWindow: GameWindow,
  targetProjectionHeld = false
): Promise<void> {
  const [runtime, statuses, probe, native, shellErrors, bodyText] = await Promise.all([
    rendererCall("getEmbeddedRuntimeState"),
    rendererCall("listRoleStatuses"),
    electronDesktopE2eProbe(),
    // The exact owner read settles this window's admitted projections. While the
    // journey holds one, that read could only end at the script timeout, and it
    // would report the launch's own wait before the launch is even submitted.
    targetProjectionHeld
      ? { omitted: "The journey is holding this window's target projection" }
      : electronDesktopE2eGameWindowRuntime(gameWindow.id).catch((error: unknown) => ({
          error: error instanceof Error ? error.message : String(error)
        })),
    runtimeTabShellErrors(),
    $("body").getText()
  ]);
  launchDiagnostics.push({
    bodyText,
    native,
    probe,
    roleId: role.id,
    runtime,
    shellErrors,
    stage,
    statuses
  });
  await writeFile(
    resolve(process.env.RION_STUDIO_E2E_ARTIFACT_DIR!, "chromium-tabs-launch-diagnostics.json"),
    `${JSON.stringify(launchDiagnostics, null, 2)}\n`
  );
}
