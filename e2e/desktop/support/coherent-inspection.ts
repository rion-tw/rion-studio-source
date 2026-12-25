const PENDING_PROJECTION = [
  "has a stale Core/native Chromium fence:",
  "has stale preference, presentation, or native fences:"
];

/**
 * Core commits a revision before the native window shows it, so an inspection
 * taken in between is refused as stale. Reading again is an observation only:
 * a fence that stays stale still fails with its own evidence.
 */
export async function readCoherentInspection<Value>(
  read: () => Promise<Value>,
  options: Readonly<{ interval?: number; timeout?: number }> = {}
): Promise<Value> {
  const deadline = Date.now() + (options.timeout ?? 5_000);
  for (;;) {
    try {
      return await read();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (Date.now() >= deadline || !PENDING_PROJECTION.some((text) => message.includes(text))) throw error;
      await new Promise((resolve) => { setTimeout(resolve, options.interval ?? 100); });
    }
  }
}
