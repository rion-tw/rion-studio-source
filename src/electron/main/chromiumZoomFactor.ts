// Chromium stores page zoom as a level (log base 1.2) and getZoomFactor()
// converts it back, so an applied factor such as 1.75, 1.9 or 4 reads back a
// few ulps away (1.7499999999999998). Core zoom factors move in 0.05 steps, so
// a tolerance far below one step still rejects any factor Chromium did not
// apply while accepting the exact factor after its level round-trip.
const CHROMIUM_ZOOM_FACTOR_TOLERANCE = 1e-9;

/** True when a Chromium zoom readback is the requested factor. */
export function sameChromiumZoomFactor(
  observed: number | undefined,
  expected: number
): boolean {
  return typeof observed === "number" && Number.isFinite(observed) &&
    Math.abs(observed - expected) <= CHROMIUM_ZOOM_FACTOR_TOLERANCE;
}
