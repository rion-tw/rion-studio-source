import { browser } from "@wdio/globals";
import {
  electronDesktopE2eFullscreenToolbarRuntime,
  electronDesktopE2eGameWindowRuntime
} from "./electron-driver";

type Owner = Awaited<ReturnType<typeof electronDesktopE2eGameWindowRuntime>>["currentRuntime"];
type Native = Awaited<ReturnType<typeof electronDesktopE2eFullscreenToolbarRuntime>>;

/**
 * The Core owner and the native host are read separately, so a topology update
 * landing between the reads tears the pair (Windows CI, 2026-11-28: owner 28,
 * native 30). Re-read until both report one window generation and topology
 * revision. A divergence that persists is returned unchanged, so the evidence
 * verifier still rejects it.
 */
export async function readGameWindowFencePair(
  windowId: string,
  input: Readonly<{ logical: boolean; hasTabs: boolean }>
): Promise<Readonly<{ owner: Owner | null; native: Native | null }>> {
  let pair: { owner: Owner | null; native: Native | null } = { owner: null, native: null };
  const consistent = async () => {
    const owner = input.logical ? (await electronDesktopE2eGameWindowRuntime(windowId)).currentRuntime : null;
    const native = input.logical && input.hasTabs ? await electronDesktopE2eFullscreenToolbarRuntime(windowId) : null;
    pair = { owner, native };
    return !owner || !native || (
      owner.windowGeneration === native.windowGeneration &&
      owner.topologyRevision === native.topologyRevision
    );
  };
  await browser.waitUntil(consistent, { interval: 100, timeout: 10_000 }).catch(() => undefined);
  return pair;
}
