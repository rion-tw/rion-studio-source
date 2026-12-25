import { describe, expect, it } from "vitest";

import {
  convertMacroCoordinateToOffset,
  convertMacroOffset,
  findNearestMacroClickAnchor,
  formatMacroCoordinateClipboard,
  isValidMacroClickOffset,
  parseMacroCoordinateClipboard
} from "../src/shared/macroCoordinates";

describe("macro coordinate clipboard format", () => {
  it("formats px and percent values with two decimal percent precision", () => {
    expect(formatMacroCoordinateClipboard({
      xPercent: 12.345,
      xPx: 123,
      yPercent: 56.789,
      yPx: 456
    })).toBe("X: 123px (12.35%), Y: 456px (56.79%)");
  });

  it("includes viewport metadata when available", () => {
    expect(formatMacroCoordinateClipboard({
      viewportHeightPx: 768,
      viewportWidthPx: 1024,
      xPercent: 12.345,
      xPx: 123,
      yPercent: 56.789,
      yPx: 456
    })).toBe("X: 123px (12.35%), Y: 456px (56.79%), Anchor: center-left, Viewport: 1024x768px");
  });

  it("formats and parses zoom-normalized reference pixels with CSS diagnostics", () => {
    const measurement = {
      anchor: "top-left" as const,
      appliedPageZoom: 0.75,
      referenceViewportHeightPx: 540,
      referenceViewportWidthPx: 960,
      viewportHeightPx: 720,
      viewportWidthPx: 1280,
      xPercent: 22.27,
      xPx: 285,
      xReferencePx: 214,
      yPercent: 0,
      yPx: 0,
      yReferencePx: 0
    };
    const formatted = formatMacroCoordinateClipboard(measurement);
    expect(formatted).toBe(
      "X: 214px (22.27%), Y: 0px (0%), Anchor: top-left, ReferenceViewport: 960x540px, CSS: X 285px, Y 0px, Viewport: 1280x720px, Zoom: 75%"
    );
    expect(parseMacroCoordinateClipboard(formatted)).toEqual(measurement);
  });

  it("parses the copied format and rounds values to macro precision", () => {
    expect(parseMacroCoordinateClipboard("X: 123px (12.345%), Y: 456px (56.789%)")).toEqual({
      xPercent: 12.35,
      xPx: 123,
      yPercent: 56.79,
      yPx: 456
    });
  });

  it("parses viewport metadata for anchored pixel pastes", () => {
    expect(parseMacroCoordinateClipboard(
      "X: 100px (9.77%), Y: 700px (91.15%), Viewport: 1024x768px"
    )).toEqual({
      viewportHeightPx: 768,
      viewportWidthPx: 1024,
      xPercent: 9.77,
      xPx: 100,
      yPercent: 91.15,
      yPx: 700
    });
  });

  it("parses an explicit anchor from the new clipboard format", () => {
    expect(parseMacroCoordinateClipboard(
      "X: 100px (9.77%), Y: 700px (91.15%), Anchor: bottom-right, Viewport: 1024x768px"
    )).toEqual({
      anchor: "bottom-right",
      viewportHeightPx: 768,
      viewportWidthPx: 1024,
      xPercent: 9.77,
      xPx: 100,
      yPercent: 91.15,
      yPx: 700
    });
  });

  it.each([
    ["top-left", 0, 0],
    ["top-center", 500, 0],
    ["top-right", 1000, 0],
    ["center-left", 0, 400],
    ["center", 500, 400],
    ["center-right", 1000, 400],
    ["bottom-left", 0, 800],
    ["bottom-center", 500, 800],
    ["bottom-right", 1000, 800]
  ] as const)("finds the nearest %s anchor in CSS pixels", (anchor, xPx, yPx) => {
    expect(findNearestMacroClickAnchor({
      viewportHeightPx: 800,
      viewportWidthPx: 1000,
      xPx,
      yPx
    })).toBe(anchor);
  });

  it("uses the fixed anchor order to break equal-distance ties", () => {
    expect(findNearestMacroClickAnchor({
      viewportHeightPx: 800,
      viewportWidthPx: 1000,
      xPx: 250,
      yPx: 0
    })).toBe("top-left");
  });

  it("converts measured absolute coordinates into anchor offsets", () => {
    const measurement = {
      viewportHeightPx: 768,
      viewportWidthPx: 1024,
      xPercent: 9.77,
      xPx: 100,
      yPercent: 91.15,
      yPx: 700
    };

    expect(convertMacroCoordinateToOffset(measurement, "bottom-right", "px"))
      .toEqual({ x: -924, y: -68 });
    expect(convertMacroCoordinateToOffset(measurement, "bottom-right", "percent"))
      .toEqual({ x: -90.23, y: -8.85 });
    expect(convertMacroCoordinateToOffset({ ...measurement, viewportHeightPx: undefined, viewportWidthPx: undefined }, "bottom-right", "px"))
      .toBeUndefined();
  });

  it("converts reference pixels using the reference viewport", () => {
    expect(convertMacroCoordinateToOffset({
      appliedPageZoom: 0.75,
      referenceViewportHeightPx: 540,
      referenceViewportWidthPx: 960,
      viewportHeightPx: 720,
      viewportWidthPx: 1280,
      xPercent: 22.27,
      xPx: 285,
      xReferencePx: 214,
      yPercent: 0,
      yPx: 0,
      yReferencePx: 0
    }, "bottom-right", "reference-px")).toEqual({ x: -746, y: -540 });
  });

  it.each([
    "",
    "X: 123px, Y: 456px",
    "X: 123px (10%), Y: 456px (50%), Viewport: 100x100px",
    "X: 123px (10%), Y: 456px (50%), Anchor: invalid, Viewport: 1000x1000px",
    "X: -1px (0%), Y: 456px (50%)",
    "X: 123px (101%), Y: 456px (50%)"
  ])("rejects malformed clipboard text %j", (value) => {
    expect(parseMacroCoordinateClipboard(value)).toBeUndefined();
  });
});

describe("macro offset conversion", () => {
  // An odd size, so half-pixel anchor positions are rounded.
  const page = {
    appliedPageZoom: 0.5, referenceViewportWidthPx: 801, referenceViewportHeightPx: 451,
    viewportWidthPx: 1602, viewportHeightPx: 902, xPercent: 0, xPx: 0, yPercent: 0, yPx: 0
  };

  it("keeps the point when the unit changes with the anchor", () => {
    expect(convertMacroOffset(
      { x: 25, y: -50 }, { anchor: "center", unit: "percent" }, { anchor: "top-left", unit: "reference-px" }, page
    )).toEqual({ x: 601, y: 1 });
    expect(convertMacroOffset(
      { x: 100, y: 40 }, { anchor: "top-left", unit: "px" }, { anchor: "top-left", unit: "reference-px" }, page
    )).toEqual({ x: 50, y: 20 });
    expect(convertMacroOffset(
      { x: 22.27, y: 0.1 }, { anchor: "center", unit: "percent" }, { anchor: "bottom-right", unit: "percent" }, page
    )).toEqual({ x: -27.73, y: -49.9 });
  });

  it("does not drift through repeated anchor changes", () => {
    const anchors = ["center", "bottom-right", "top-center", "center", "top-left"] as const;
    let anchor: (typeof anchors)[number] = "top-left";
    let offset = { x: 300, y: 200 };
    for (const next of [...anchors, ...anchors]) {
      offset = convertMacroOffset(offset, { anchor, unit: "reference-px" }, { anchor: next, unit: "reference-px" }, page)!;
      anchor = next;
    }
    expect(offset).toEqual({ x: 300, y: 200 });
  });

  it("needs the page size only for a real change", () => {
    const unknown = { xPercent: 0, xPx: 0, yPercent: 0, yPx: 0 };
    const px = { anchor: "center", unit: "px" } as const;
    expect(convertMacroOffset({ x: 1, y: 2 }, px, px, unknown)).toEqual({ x: 1, y: 2 });
    expect(convertMacroOffset({ x: 1, y: 2 }, px, { ...px, anchor: "top-left" }, unknown)).toBeUndefined();
  });
});

describe("macro click offset validation", () => {
  it("accepts the same offsets Core's click normalization accepts", () => {
    for (const value of [-100, -0.01, 0, 33.33, 100]) {
      expect(isValidMacroClickOffset(value, "percent")).toBe(true);
    }
    for (const value of [-100.01, 100.01, 150, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(isValidMacroClickOffset(value, "percent")).toBe(false);
    }
    for (const unit of ["px", "reference-px"] as const) {
      expect(isValidMacroClickOffset(-5000, unit)).toBe(true);
      expect(isValidMacroClickOffset(Number.MAX_SAFE_INTEGER, unit)).toBe(true);
      expect(isValidMacroClickOffset(Number.MAX_SAFE_INTEGER * 2, unit)).toBe(false);
      expect(isValidMacroClickOffset(Number.NaN, unit)).toBe(false);
    }
  });
});
