import process from "node:process";

let activeProcessGroupId;
let interruptsBound = false;

/** Ends everything the current phase left in its detached macOS process group. */
export function releaseDesktopE2eProcessGroup() {
  // WebDriverIO can exit while its ChromeDriver children remain. The isolated
  // group contains only this phase, including any orphaned drivers.
  const processGroupId = activeProcessGroupId;
  activeProcessGroupId = undefined;
  if (!processGroupId) return;
  try {
    process.kill(-processGroupId, "SIGKILL");
  } catch (error) {
    if (error?.code !== "ESRCH") throw error;
  }
}

/**
 * Makes this process responsible for a detached phase group. A terminal
 * interrupt reaches only the foreground group, so it has to be handed on, or the
 * phase keeps driving the desktop after its runner is gone.
 */
export function ownDesktopE2eProcessGroup(processGroupId, onInterrupt = () => undefined) {
  activeProcessGroupId = processGroupId;
  if (interruptsBound) return;
  interruptsBound = true;
  for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"]) {
    process.once(signal, () => {
      try {
        releaseDesktopE2eProcessGroup();
        onInterrupt();
      } finally {
        process.kill(process.pid, signal);
      }
    });
  }
}
