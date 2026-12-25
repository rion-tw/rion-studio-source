// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type JSX, useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { SelectionGroupOutlines, SelectionMarquee } from "../src/renderer/src/components/ListSelection";
import { WindowDragHandle } from "../src/renderer/src/components/WindowDragHandle";
import { useListSelection } from "../src/renderer/src/hooks/useListSelection";

beforeAll(() => {
  if (!("PointerEvent" in window)) {
    Object.defineProperty(window, "PointerEvent", {
      configurable: true,
      value: MouseEvent
    });
  }
  Object.defineProperties(HTMLElement.prototype, {
    hasPointerCapture: {
      configurable: true,
      value: () => false
    },
    releasePointerCapture: {
      configurable: true,
      value: () => undefined
    },
    setPointerCapture: {
      configurable: true,
      value: () => undefined
    }
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("list selection", () => {
  it("starts a marquee only after an intentional drag distance and selects intersecting items", () => {
    let nextFrame: FrameRequestCallback | undefined;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      nextFrame = callback;
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    render(<SelectionHarness ids={["one", "two"]} />);
    setBounds(screen.getByTestId("one"), 10, 10, 40, 40);
    setBounds(screen.getByTestId("two"), 80, 10, 40, 40);
    const collection = screen.getByTestId("collection");
    const setPointerCapture = vi.spyOn(collection, "setPointerCapture");

    fireEvent.pointerDown(collection, { button: 0, clientX: 0, clientY: 0, isPrimary: true, pointerId: 1 });
    expect(setPointerCapture).not.toHaveBeenCalled();
    fireEvent.pointerMove(collection, { buttons: 1, clientX: 2, clientY: 2, isPrimary: true, pointerId: 1 });
    expect(screen.getByTestId("selected").textContent).toBe("");
    expect(setPointerCapture).not.toHaveBeenCalled();

    fireEvent.pointerMove(collection, { buttons: 1, clientX: 7, clientY: 0, isPrimary: true, pointerId: 1 });
    expect(screen.getByTestId("selected").textContent).toBe("");
    expect(setPointerCapture).not.toHaveBeenCalled();

    fireEvent.pointerMove(collection, { buttons: 1, clientX: 55, clientY: 55, isPrimary: true, pointerId: 1 });
    expect(screen.getByTestId("selected").textContent).toBe("");
    expect(setPointerCapture).toHaveBeenCalledOnce();
    expect(setPointerCapture).toHaveBeenCalledWith(1);
    act(() => nextFrame?.(0));
    expect(screen.getByTestId("selected").textContent).toBe("one");

    fireEvent.pointerMove(collection, { buttons: 1, clientX: 65, clientY: 55, isPrimary: true, pointerId: 1 });
    fireEvent.pointerMove(collection, { buttons: 1, clientX: 125, clientY: 55, isPrimary: true, pointerId: 1 });
    expect(screen.getByTestId("selected").textContent).toBe("one");
    act(() => nextFrame?.(16));
    expect(screen.getByTestId("selected").textContent).toBe("one,two");
    fireEvent.pointerUp(collection, { clientX: 55, clientY: 55, isPrimary: true, pointerId: 1 });
  });

  it("flushes the latest marquee position when the pointer ends before the next frame", () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 7);
    const cancelFrame = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    render(<SelectionHarness ids={["one", "two"]} />);
    setBounds(screen.getByTestId("one"), 10, 10, 40, 40);
    setBounds(screen.getByTestId("two"), 80, 10, 40, 40);
    const collection = screen.getByTestId("collection");

    fireEvent.pointerDown(collection, { button: 0, clientX: 0, clientY: 0, isPrimary: true, pointerId: 3 });
    fireEvent.pointerMove(collection, { buttons: 1, clientX: 55, clientY: 55, isPrimary: true, pointerId: 3 });
    expect(screen.getByTestId("selected").textContent).toBe("");

    fireEvent.pointerUp(collection, { clientX: 55, clientY: 55, isPrimary: true, pointerId: 3 });

    expect(screen.getByTestId("selected").textContent).toBe("one");
    expect(cancelFrame).toHaveBeenCalledWith(7);
  });

  it("keeps the restored selection when the pointer is released after an Escape-cancelled marquee", () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 7);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    render(<SelectionHarness ids={["one", "two"]} />);
    setBounds(screen.getByTestId("one"), 10, 10, 40, 40);
    setBounds(screen.getByTestId("two"), 80, 10, 40, 40);
    const collection = screen.getByTestId("collection");
    fireEvent.click(screen.getByTestId("two"), { ctrlKey: true });

    fireEvent.pointerDown(collection, { button: 0, clientX: 0, clientY: 0, ctrlKey: true, isPrimary: true, pointerId: 4 });
    fireEvent.pointerMove(collection, { buttons: 1, clientX: 55, clientY: 55, isPrimary: true, pointerId: 4 });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("selected").textContent).toBe("two");

    // Chromium targets the click at the capturing collection.
    fireEvent.pointerUp(collection, { clientX: 55, clientY: 55, isPrimary: true, pointerId: 4 });
    fireEvent.click(collection);
    expect(screen.getByTestId("selected").textContent).toBe("two");
  });

  it("disarms a pending marquee whose button was released outside the collection", () => {
    render(<SelectionHarness ids={["one", "two"]} />);
    setBounds(screen.getByTestId("one"), 10, 10, 40, 40);
    const collection = screen.getByTestId("collection");
    const setPointerCapture = vi.spyOn(collection, "setPointerCapture");

    fireEvent.pointerDown(collection, { button: 0, clientX: 0, clientY: 0, isPrimary: true, pointerId: 5 });
    fireEvent.pointerMove(collection, { buttons: 1, clientX: 3, clientY: 3, isPrimary: true, pointerId: 5 });
    // The release happened outside; only hover moves (no button) arrive now.
    fireEvent.pointerMove(collection, { buttons: 0, clientX: 55, clientY: 55, isPrimary: true, pointerId: 5 });
    fireEvent.pointerMove(collection, { buttons: 0, clientX: 70, clientY: 70, isPrimary: true, pointerId: 5 });
    expect(setPointerCapture).not.toHaveBeenCalled();
    expect(document.body.classList.contains("list-marquee-active")).toBe(false);
    expect(screen.getByTestId("selected").textContent).toBe("");
  });

  it("supports macOS Meta, Windows Ctrl, Shift ranges, select-all, and Escape", () => {
    render(<SelectionHarness ids={["one", "two", "three"]} />);

    fireEvent.click(screen.getByTestId("one"), { metaKey: true });
    fireEvent.click(screen.getByTestId("three"), { ctrlKey: true });
    expect(screen.getByTestId("selected").textContent).toBe("one,three");

    fireEvent.click(screen.getByTestId("two"), { shiftKey: true });
    expect(screen.getByTestId("selected").textContent).toBe("two,three");

    fireEvent.keyDown(window, { ctrlKey: true, key: "a" });
    expect(screen.getByTestId("selected").textContent).toBe("one,two,three");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("selected").textContent).toBe("");
  });

  it("preserves normal clicks and enters selection only with an intentional gesture", () => {
    const onAction = vi.fn();
    render(<SelectionHarness ids={["one"]} onAction={onAction} />);
    const item = screen.getByTestId("one");
    const action = screen.getByRole("button", { name: "Open one" });

    fireEvent.click(item);
    expect(screen.getByTestId("selected").textContent).toBe("");

    fireEvent.click(action);
    expect(onAction).toHaveBeenCalledOnce();
    expect(screen.getByTestId("selected").textContent).toBe("");

    fireEvent.click(action, { metaKey: true });
    expect(onAction).toHaveBeenCalledOnce();
    expect(screen.getByTestId("selected").textContent).toBe("one");
  });

  it("does not start a marquee from a window drag region", () => {
    render(<SelectionHarness ids={["one"]} includeWindowDragHandle />);
    const collection = screen.getByTestId("collection");
    const dragHandle = screen.getByTestId("window-drag-handle");

    fireEvent.pointerDown(dragHandle, { button: 0, clientX: 0, clientY: 0, isPrimary: true, pointerId: 4 });
    fireEvent.pointerMove(collection, { buttons: 1, clientX: 40, clientY: 40, isPrimary: true, pointerId: 4 });

    expect(screen.getByTestId("selected").textContent).toBe("");
    expect(document.querySelector("[data-selection-marquee]")).toBeNull();
  });

  it("keeps the selection when a portaled toolbar or a dialog is clicked or dragged", () => {
    render(<SelectionHarness ids={["one", "two"]} includeOverlays />);
    fireEvent.click(screen.getByTestId("one"), { metaKey: true });
    fireEvent.click(screen.getByTestId("two"), { ctrlKey: true });
    expect(screen.getByTestId("selected").textContent).toBe("one,two");

    fireEvent.click(screen.getByText("2 selected"));
    fireEvent.click(screen.getByText("Rename one"));
    fireEvent.pointerDown(screen.getByText("Rename one"), {
      button: 0, clientX: 0, clientY: 0, isPrimary: true, pointerId: 5
    });
    fireEvent.pointerMove(screen.getByTestId("collection"), { buttons: 1,
      clientX: 40, clientY: 40, isPrimary: true, pointerId: 5
    });
    expect(document.querySelector("[data-selection-marquee]")).toBeNull();
    expect(screen.getByTestId("selected").textContent).toBe("one,two");

    fireEvent.click(screen.getByTestId("collection"));
    expect(screen.getByTestId("selected").textContent).toBe("");
  });

  it("ignores select-all and Escape while an aria-modal dialog is open", () => {
    render(<SelectionHarness ids={["one", "two"]} includeModal />);
    fireEvent.click(screen.getByTestId("one"), { metaKey: true });
    fireEvent.keyDown(screen.getByRole("button", { name: "Import" }), { ctrlKey: true, key: "a" });
    expect(screen.getByTestId("selected").textContent).toBe("one");
    fireEvent.keyDown(screen.getByRole("button", { name: "Import" }), { key: "Escape" });
    expect(screen.getByTestId("selected").textContent).toBe("one");
  });

  it("prunes selected ids when filtering changes the visible collection", () => {
    const { rerender } = render(<SelectionHarness ids={["one", "two"]} />);
    fireEvent.keyDown(window, { metaKey: true, key: "a" });
    expect(screen.getByTestId("selected").textContent).toBe("one,two");

    rerender(<SelectionHarness ids={["two"]} />);
    expect(screen.getByTestId("selected").textContent).toBe("two");
  });

  it("tracks list items for group outlines only while something is selected", () => {
    const container = document.createElement("div");
    container.innerHTML = '<div data-selection-id="a"></div><div data-selection-id="b"></div>';
    setBounds(container.children[0] as HTMLElement, 0, 0, 10, 10);
    const query = vi.spyOn(container, "querySelectorAll");
    const ids = ["a", "b"];
    const view = render(
      <SelectionGroupOutlines container={container} orderedIds={ids} selectedIds={new Set()} />
    );
    fireEvent.scroll(container);
    expect(query).not.toHaveBeenCalled();

    view.rerender(<SelectionGroupOutlines container={container} orderedIds={ids} selectedIds={new Set(["a"])} />);
    expect(container.querySelectorAll("[data-selection-group-outline]")).toHaveLength(1);
    view.rerender(<SelectionGroupOutlines container={container} orderedIds={ids} selectedIds={new Set()} />);
    expect(container.querySelectorAll("[data-selection-group-outline]")).toHaveLength(0);
  });

  it("keeps the marquee in the scroll container and extends its selection while auto-scrolling", () => {
    let nextFrame: FrameRequestCallback | undefined;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      nextFrame = callback;
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
    render(<SelectionHarness ids={["one", "two"]} />);
    const scrollContainer = screen.getByTestId("scroll-container");
    const collection = screen.getByTestId("collection");
    setBounds(scrollContainer, 100, 50, 200, 100);
    setScrollableBounds(screen.getByTestId("one"), scrollContainer, 10, 30, 40, 20);
    setScrollableBounds(screen.getByTestId("two"), scrollContainer, 10, 110, 40, 20);

    fireEvent.pointerDown(collection, { button: 0, clientX: 110, clientY: 70, isPrimary: true, pointerId: 2 });
    fireEvent.pointerMove(collection, { buttons: 1, clientX: 150, clientY: 148, isPrimary: true, pointerId: 2 });
    expect(screen.getByTestId("selected").textContent).toBe("");
    expect(document.querySelector("[data-selection-marquee]")).toBeNull();

    act(() => nextFrame?.(0));

    const marquee = document.querySelector<HTMLElement>("[data-selection-marquee]");
    expect(marquee?.parentElement).toBe(scrollContainer);
    expect(marquee?.className).toContain("absolute");
    expect(marquee?.className).not.toContain("fixed");
    expect(marquee?.style.top).toBe("20px");
    expect(scrollContainer.scrollTop).toBeGreaterThan(0);
    expect(screen.getByTestId("selected").textContent).toBe("one,two");
    expect(Number.parseFloat(marquee?.style.height ?? "0")).toBeGreaterThan(78);
    fireEvent.pointerUp(collection, { clientX: 150, clientY: 148, isPrimary: true, pointerId: 2 });
  });
});

function SelectionHarness({
  ids,
  includeModal = false,
  includeOverlays = false,
  includeWindowDragHandle = false,
  onAction = () => undefined
}: {
  ids: string[];
  includeModal?: boolean;
  includeOverlays?: boolean;
  includeWindowDragHandle?: boolean;
  onAction?: () => void;
}): JSX.Element {
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const [scrollContainer, setScrollContainer] = useState<HTMLElement | null>(null);
  const selection = useListSelection({ orderedIds: ids, scrollContainerRef });
  const setScrollContainerRef = useCallback((element: HTMLElement | null): void => {
    scrollContainerRef.current = element;
    setScrollContainer(element);
  }, []);

  return (
    <section ref={setScrollContainerRef} data-testid="scroll-container">
      <div data-testid="collection" {...selection.collectionProps}>
        {includeWindowDragHandle ? <WindowDragHandle data-testid="window-drag-handle" /> : null}
        {includeOverlays ? (
          <>
            {createPortal(
              <div role="toolbar"><span>{selection.selectedIds.size} selected</span></div>,
              document.body
            )}
            <dialog open><p>Rename one</p></dialog>
          </>
        ) : null}
        {includeModal ? createPortal(
          <div role="dialog" aria-modal="true"><button type="button">Import</button></div>,
          document.body
        ) : null}
        {ids.map((id) => (
          <div
            key={id}
            ref={selection.registerItem(id)}
            data-selection-id={id}
            data-testid={id}
            onClickCapture={(event) => selection.handleItemClick(event, id)}
          >
            <button type="button" onClick={onAction}>Open {id}</button>
          </div>
        ))}
      </div>
      <output data-testid="selected">
        {ids.filter((id) => selection.selectedIds.has(id)).join(",")}
      </output>
      <SelectionMarquee container={scrollContainer} rect={selection.selectionRect} />
    </section>
  );
}

function setBounds(element: HTMLElement, left: number, top: number, width: number, height: number): void {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      bottom: top + height,
      height,
      left,
      right: left + width,
      top,
      width,
      x: left,
      y: top,
      toJSON: () => ({})
    })
  });
}

function setScrollableBounds(
  element: HTMLElement,
  scrollContainer: HTMLElement,
  contentLeft: number,
  contentTop: number,
  width: number,
  height: number
): void {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => {
      const containerBounds = scrollContainer.getBoundingClientRect();
      const left = containerBounds.left + contentLeft - scrollContainer.scrollLeft;
      const top = containerBounds.top + contentTop - scrollContainer.scrollTop;
      return {
        bottom: top + height,
        height,
        left,
        right: left + width,
        top,
        width,
        x: left,
        y: top,
        toJSON: () => ({})
      };
    }
  });
}
