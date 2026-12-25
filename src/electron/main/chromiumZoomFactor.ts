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

interface ChromiumPageZoomContents {
  readonly getZoomFactor: () => number;
  readonly isCrashed?: () => boolean;
  readonly setZoomFactor: (factor: number) => void;
}

/**
 * Core-owned effective zoom of one WebContents. Chromium ignores setZoomFactor
 * while the main frame has no live renderer (before the first commit and after
 * a crash) and keeps zoom per host, so the target lives here and the owner
 * projects it at every main-frame commit.
 */
export class ChromiumPageZoom {
  readonly #contents: ChromiumPageZoomContents;
  #committed = false;
  #target: number;

  constructor(contents: ChromiumPageZoomContents, target: number) {
    this.#contents = contents;
    this.#target = target;
  }

  get target(): number { return this.#target; }

  /** The native factor, or the target that the next commit will project. */
  read(): number {
    return this.#accepted() ? this.#contents.getZoomFactor() : this.#target;
  }

  /** False, keeping the previous target, when Chromium did not apply it. */
  set(target: number): boolean {
    const previous = this.#target;
    this.#target = target;
    if (this.#project()) return true;
    this.#target = previous;
    return false;
  }

  /** Projects the target onto a main-frame document that has just committed. */
  documentCommitted(): boolean {
    this.#committed = true;
    return this.#project();
  }

  #accepted(): boolean {
    return this.#committed && this.#contents.isCrashed?.() !== true;
  }

  #project(): boolean {
    if (!this.#accepted() ||
      sameChromiumZoomFactor(this.#contents.getZoomFactor(), this.#target)) return true;
    this.#contents.setZoomFactor(this.#target);
    return sameChromiumZoomFactor(this.#contents.getZoomFactor(), this.#target);
  }
}
