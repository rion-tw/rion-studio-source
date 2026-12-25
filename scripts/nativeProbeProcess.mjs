import { spawn } from "node:child_process";
import { once } from "node:events";

/** Runs one probe host to completion, echoing and returning everything it printed. */
export async function runNativeProbe({ entry, env, executable, label }) {
  const child = spawn(executable, [entry], {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  for (const [stream, target] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      target.write(chunk);
      output += chunk;
    });
  }
  // Unlike `exit`, `close` follows the last byte of both pipes, so completion
  // evidence and late errors are both in the returned output.
  const [code, signal] = await once(child, "close");
  if (code !== 0) throw new Error(`${label} probe failed: ${code ?? signal}`);
  return output;
}
