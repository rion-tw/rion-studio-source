import { execFile } from "node:child_process";

import { compiledMacosSwiftExecutable } from "./compiled-macos-swift";

/** Keep one HID source alive until the read-only held-gesture evidence finishes. */
export async function dragMacosNativeDivider(input: {
  startX: number; startY: number; endX: number; endY: number;
  whileDragging?: () => Promise<void>;
}): Promise<void> {
  const coordinates = [input.startX, input.startY, input.endX, input.endY];
  if (coordinates.some(value => !Number.isFinite(value))) throw new Error("Invalid native divider coordinates");
  const executable = await compiledMacosSwiftExecutable("macos-divider-drag");
  let held = false;
  let resolveHeld!: () => void;
  let rejectHeld!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => { resolveHeld = resolve; rejectHeld = reject; });
  let complete!: (error: Error | null) => void;
  const completion = new Promise<Error | null>(resolve => { complete = resolve; });
  const child = execFile(executable, coordinates.map(String), { timeout: 120_000 }, error => {
    if (!held) rejectHeld(error ?? new Error("Native divider input exited before its held observation"));
    complete(error);
  });
  let output = "";
  child.stdout?.on("data", chunk => {
    output += String(chunk);
    if (!held && output.split(/\r?\n/u).includes("HELD")) { held = true; resolveHeld(); }
  });
  let primaryError: unknown;
  try { await ready; await input.whileDragging?.(); }
  catch (error) { primaryError = error; }
  finally { child.stdin?.end(); }
  const releaseError = await completion;
  if (primaryError && releaseError) throw new AggregateError([primaryError, releaseError], "Divider evidence and input cleanup failed");
  if (releaseError) throw releaseError;
  if (primaryError) throw primaryError;
}
