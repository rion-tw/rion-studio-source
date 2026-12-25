import type { GameBrowserSettingsRecord } from "./generated";

export type BackgroundFrameRate = GameBrowserSettingsRecord["backgroundFrameRate"];

/** Frames per second for pages nobody is working in; 0 leaves them at full speed. */
export const BACKGROUND_FRAME_RATES = [0, 30, 15, 10] as const satisfies readonly BackgroundFrameRate[];

export function isBackgroundFrameRate(value: unknown): value is BackgroundFrameRate {
  return (BACKGROUND_FRAME_RATES as readonly unknown[]).includes(value);
}
