// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { Slider } from "../src/renderer/src/components/ui/slider";

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class ResizeObserver {
    disconnect(): void {}
    observe(): void {}
    unobserve(): void {}
  });
});

afterEach(cleanup);

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("Slider", () => {
  it("announces aria-valuetext on the element that carries role=slider", () => {
    render(
      <Slider aria-label="Effect level" aria-valuetext="Medium" max={3} min={0} step={1} value={[2]} />
    );

    const slider = screen.getByRole("slider", { name: "Effect level" });
    expect(slider.getAttribute("aria-valuenow")).toBe("2");
    expect(slider.getAttribute("aria-valuetext")).toBe("Medium");
  });
});
