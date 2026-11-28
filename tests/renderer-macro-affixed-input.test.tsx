// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AffixedInput } from "../src/renderer/src/features/macros/MacroEditorControls";

afterEach(cleanup);

function Harness({ initial, onCommit }: { initial: number; onCommit: (value: number) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <AffixedInput
      aria-label="X offset"
      disabled={false}
      max={100}
      min={-100}
      onChange={(next) => {
        onCommit(next);
        setValue(next);
      }}
      value={value}
      widthClassName="w-24"
    />
  );
}

describe("AffixedInput", () => {
  it("keeps an empty or sign-only entry instead of rewriting it to 0", () => {
    const onCommit = vi.fn();
    render(<Harness initial={12} onCommit={onCommit} />);
    const input = screen.getByRole("spinbutton", { name: "X offset" }) as HTMLInputElement;

    // A number field reports "" while it holds only "-" or nothing at all.
    fireEvent.change(input, { target: { value: "" } });
    expect(input.value).toBe("");
    expect(onCommit).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "-50" } });
    expect(onCommit).toHaveBeenLastCalledWith(-50);
    expect(input.value).toBe("-50");
  });

  it("restores the committed value when an unfinished entry loses focus", () => {
    const onCommit = vi.fn();
    render(<Harness initial={7} onCommit={onCommit} />);
    const input = screen.getByRole("spinbutton", { name: "X offset" }) as HTMLInputElement;

    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);

    expect(input.value).toBe("7");
    expect(onCommit).not.toHaveBeenCalled();
  });
});
