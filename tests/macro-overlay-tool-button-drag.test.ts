// @vitest-environment jsdom

import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readSourceTreeSync } from "./helpers/readSourceTree";

const script = readSourceTreeSync("src/shared/browser-overlay/macroOverlayRuntime.js")
  .replace(
    JSON.stringify("__RION_STUDIO_MACRO_OVERLAY_SHORTCUT_GUARD__"),
    readFileSync("src/shared/browser-overlay/macroOverlayShortcutGuard.js", "utf8").trim()
  )
  .replace(JSON.stringify("__RION_STUDIO_MACRO_OVERLAY_TRUSTED_EVENT_GUARD__"), "() => true")
  .replace(JSON.stringify("__RION_STUDIO_MACRO_OVERLAY_BINDING__"), "window.rionStudioMacroOverlay")
  .replace(JSON.stringify("__RION_STUDIO_MACRO_OVERLAY_CSS__"), '""')
  .replace(JSON.stringify("__RION_STUDIO_MACRO_COORDINATE_MEASUREMENT_MODULE_SOURCE__"), '""')
  .replace(
    JSON.stringify("__RION_STUDIO_MACRO_COORDINATE_MEASUREMENT_MODULE_IMPORTER__"),
    "() => Promise.reject(new Error('unused'))"
  );

type Position = Readonly<{ xBasisPoints: number; yBasisPoints: number }>;
type Request = Readonly<{ type: string } & Partial<Position>>;
type OverlayWindow = Window & {
  __rionStudioMacroOverlay?: { dispose: () => void; refresh: () => Promise<void> };
  rionStudioMacroOverlay?: (request: Request) => Promise<unknown>;
};

const overlayWindow = window as unknown as OverlayWindow;
const viewport = { height: 800, width: 1000 };
const buttonSize = 30;
const topRight: Position = { xBasisPoints: 10_000, yBasisPoints: 0 };
/** Where the 30 px button sits at the default position with its 8 px margin. */
const start = { clientX: 970, clientY: 20 };

describe("macro tool button drag", () => {
  beforeEach(() => {
    document.body.innerHTML = "<canvas></canvas>";
    for (const [property, value] of [["clientWidth", viewport.width], ["clientHeight", viewport.height]] as const) {
      Object.defineProperty(document.documentElement, property, { configurable: true, value });
    }
  });

  afterEach(() => {
    overlayWindow.__rionStudioMacroOverlay?.dispose();
    delete overlayWindow.__rionStudioMacroOverlay;
    delete overlayWindow.rionStudioMacroOverlay;
    Reflect.deleteProperty(document.documentElement, "clientWidth");
    Reflect.deleteProperty(document.documentElement, "clientHeight");
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("moves with the pointer, saves the share of free travel once, and does not open the app", async () => {
    const { requests, toolbar, trigger } = await install();
    const pageMove = vi.fn();
    document.addEventListener("pointermove", pageMove);
    document.addEventListener("mousemove", pageMove);

    pointer(trigger, "pointerdown", start);
    pointer(trigger, "pointermove", { clientX: 497, clientY: 397 });
    pointer(trigger, "mousemove", { clientX: 497, clientY: 397 });
    // left = 497 - (970 - 962) - 8 = 481 of 954 px; top = 397 - (20 - 8) - 8 = 377 of 754 px.
    expect(position(toolbar)).toEqual({ xBasisPoints: 5042, yBasisPoints: 5000 });
    expect(requests("move-tool-button")).toEqual([]);

    release(trigger, { clientX: 497, clientY: 397 });
    document.removeEventListener("pointermove", pageMove);
    document.removeEventListener("mousemove", pageMove);

    await vi.waitFor(() => expect(requests("move-tool-button")).toEqual([
      { type: "move-tool-button", xBasisPoints: 5042, yBasisPoints: 5000 }
    ]));
    expect(requests("open")).toEqual([]);
    expect(pageMove).not.toHaveBeenCalled();
    expect(position(toolbar)).toEqual({ xBasisPoints: 5042, yBasisPoints: 5000 });
  });

  it("treats a press that wobbles under the threshold as a click", async () => {
    const { requests, trigger } = await install();

    pointer(trigger, "pointerdown", start);
    pointer(trigger, "pointermove", { clientX: start.clientX + 2, clientY: start.clientY + 2 });
    release(trigger, { clientX: start.clientX + 2, clientY: start.clientY + 2 });

    await vi.waitFor(() => expect(requests("open")).toHaveLength(1));
    expect(requests("move-tool-button")).toEqual([]);
  });

  it("opens the app on the first click after a drag", async () => {
    const { requests, trigger } = await install();
    drag(trigger, { clientX: 300, clientY: 300 });

    pointer(trigger, "pointerdown", start);
    release(trigger, start);

    await vi.waitFor(() => expect(requests("open")).toHaveLength(1));
  });

  it("clamps to the viewport and turns the menu toward the free side", async () => {
    const { toolbar, trigger } = await install();
    expect(toolbar.dataset).toMatchObject({ menuX: "end", menuY: "below" });

    drag(trigger, { clientX: -400, clientY: 5000 });

    expect(position(toolbar)).toEqual({ xBasisPoints: 0, yBasisPoints: 10_000 });
    expect(toolbar.dataset).toMatchObject({ menuX: "start", menuY: "above" });
  });

  it("keeps the dropped position while a list response still carries the old one", async () => {
    let finishMove: (value: unknown) => void = () => undefined;
    const { controller, toolbar, trigger } = await install((request) => request.type === "move-tool-button"
      ? new Promise((resolve) => { finishMove = resolve; })
      : Promise.resolve(view(topRight)));
    const dropped = { xBasisPoints: 0, yBasisPoints: 0 };

    drag(trigger, { clientX: 0, clientY: 0 });
    await controller.refresh();
    expect(position(toolbar)).toEqual(dropped);

    finishMove(view(dropped));
    await vi.waitFor(() => expect(position(toolbar)).toEqual(dropped));
  });

  it("returns to the stored position when saving fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { toolbar, trigger } = await install((request) => request.type === "move-tool-button"
      ? Promise.reject(new Error("offline"))
      : Promise.resolve(view(topRight)));

    drag(trigger, { clientX: 0, clientY: 0 });

    await vi.waitFor(() => expect(position(toolbar)).toEqual(topRight));
  });

  it.each([
    ["a cancelled pointer", (trigger: HTMLElement) => pointer(trigger, "pointercancel", start)],
    ["a release the page never saw", (trigger: HTMLElement) =>
      pointer(trigger, "pointermove", { clientX: 200, clientY: 200 }, 0)]
  ])("puts the button back without saving after %s", async (_name, end) => {
    const { requests, toolbar, trigger } = await install();
    pointer(trigger, "pointerdown", start);
    pointer(trigger, "pointermove", { clientX: 400, clientY: 400 });

    end(trigger);

    expect(position(toolbar)).toEqual(topRight);
    pointer(trigger, "pointermove", { clientX: 600, clientY: 600 });
    expect(position(toolbar)).toEqual(topRight);
    expect(requests("move-tool-button")).toEqual([]);
  });

  it("follows a position another role saved", async () => {
    let stored = topRight;
    const { controller, toolbar } = await install(() => Promise.resolve(view(stored)));

    stored = { xBasisPoints: 1234, yBasisPoints: 4321 };
    await controller.refresh();

    expect(position(toolbar)).toEqual(stored);
  });
});

function view(macroToolButtonPosition: Position): unknown {
  return { macroToolButtonPosition, macros: [], statuses: [] };
}

async function install(respond?: (request: Request) => Promise<unknown>) {
  let stored = topRight;
  const binding = vi.fn(respond ?? (async (request: Request) => {
    if (request.type === "move-tool-button") {
      stored = { xBasisPoints: request.xBasisPoints!, yBasisPoints: request.yBasisPoints! };
    }
    return view(stored);
  }));
  overlayWindow.rionStudioMacroOverlay = binding;
  window.eval(script);
  const controller = overlayWindow.__rionStudioMacroOverlay!;
  await controller.refresh();
  const root = document.getElementById("rion-studio-macro-overlay-v62")!.shadowRoot!;
  const trigger = root.querySelector<HTMLElement>(".trigger")!;
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(
    new DOMRect(viewport.width - 8 - buttonSize, 8, buttonSize, buttonSize)
  );
  return {
    controller,
    requests: (type: string) => binding.mock.calls.map(([request]) => request)
      .filter((request) => request.type === type),
    toolbar: root.querySelector<HTMLElement>(".toolbar")!,
    trigger
  };
}

function position(toolbar: HTMLElement): Position {
  const read = (axis: string) =>
    Math.round(Number(toolbar.style.getPropertyValue(`--tool-button-${axis}`)) * 10_000);
  return { xBasisPoints: read("x"), yBasisPoints: read("y") };
}

function pointer(
  target: HTMLElement,
  type: string,
  point: Readonly<{ clientX: number; clientY: number }>,
  buttons = 1
): void {
  target.dispatchEvent(Object.assign(new MouseEvent(type, {
    bubbles: true, button: 0, buttons, cancelable: true, composed: true, ...point
  }), { isPrimary: true, pointerId: 1 }));
}

function release(target: HTMLElement, point: Readonly<{ clientX: number; clientY: number }>): void {
  for (const type of ["pointerup", "mouseup", "click"]) pointer(target, type, point, 0);
}

function drag(target: HTMLElement, to: Readonly<{ clientX: number; clientY: number }>): void {
  pointer(target, "pointerdown", start);
  pointer(target, "pointermove", to);
  release(target, to);
}
