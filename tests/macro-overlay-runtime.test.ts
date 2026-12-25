// @vitest-environment jsdom

import { readSourceTree as readFile } from "./helpers/readSourceTree";

import { afterEach, describe, expect, it, vi } from "vitest";

type OverlayRequest = { type: string; macroId?: string; [key: string]: unknown };
type OverlayController = {
  clearSuppressedMiddleButtonShortcut(dispatchId: string): boolean;
  dispose(): void;
  refresh(): Promise<void>;
  refreshFromNative(refreshId: string): Promise<void>;
  suppressNextMiddleButtonShortcut(dispatchId: string): boolean;
};
type OverlayStatus = {
  iteration: number;
  lastClick?: { sequence: number; stepId: string };
  macroId: string;
  roleId: string;
  startedAt: string;
  state: string;
  updatedAt: string;
};

async function overlayRuntimeSource() {
  const [runtimeSource, guardSource, coordinateMeasurementModuleSource] = await Promise.all([
    readFile("src/shared/browser-overlay/macroOverlayRuntime.js", "utf8"),
    readFile("src/shared/browser-overlay/macroOverlayShortcutGuard.js", "utf8"),
    readFile("src/shared/browser-overlay/macroCoordinateMeasurement.js", "utf8")
  ]);
  return runtimeSource
    .replace(JSON.stringify("__RION_STUDIO_MACRO_OVERLAY_SHORTCUT_GUARD__"), guardSource.trim())
    .replace(
      JSON.stringify("__RION_STUDIO_MACRO_OVERLAY_TRUSTED_EVENT_GUARD__"),
      "() => true"
    )
    .replace(
      JSON.stringify("__RION_STUDIO_MACRO_OVERLAY_BINDING__"),
      "window.rionStudioMacroOverlay"
    )
    .replace(JSON.stringify("__RION_STUDIO_MACRO_OVERLAY_CSS__"), JSON.stringify(""))
    .replace(
      JSON.stringify("__RION_STUDIO_MACRO_COORDINATE_MEASUREMENT_MODULE_SOURCE__"),
      JSON.stringify(coordinateMeasurementModuleSource)
    )
    .replace(
      JSON.stringify("__RION_STUDIO_MACRO_COORDINATE_MEASUREMENT_MODULE_IMPORTER__"),
      "window.__rionTestCoordinateMeasurementModuleImporter"
    );
}

function overlayController() {
  return (window as unknown as { __rionStudioMacroOverlay: OverlayController })
    .__rionStudioMacroOverlay;
}

afterEach(() => {
  (window as unknown as { __rionStudioMacroOverlay?: { dispose(): void } })
    .__rionStudioMacroOverlay?.dispose();
  delete (window as unknown as Record<string, unknown>).__rionTestCoordinateMeasurementModuleImporter;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function installCoordinateModuleUrl() {
  const source = await readFile("src/shared/browser-overlay/macroCoordinateMeasurement.js", "utf8");
  Object.defineProperty(window.URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => `data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`)
  });
  Object.defineProperty(window.URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn()
  });
  Object.defineProperty(window, "__rionTestCoordinateMeasurementModuleImporter", {
    configurable: true,
    value: (url: string) => import(url)
  });
}

describe("shell-neutral macro overlay runtime", () => {
  it("emits an exact native refresh receipt only after state and presentation apply", async () => {
    const pending = (() => {
      let resolve!: (value: unknown) => void;
      const promise = new Promise<unknown>((resolvePromise) => {
        resolve = resolvePromise;
      });
      return { promise, resolve };
    })();
    let listCount = 0;
    const binding = vi.fn((request: OverlayRequest) => {
      if (request.type !== "list") return Promise.resolve({});
      listCount += 1;
      if (listCount === 1) {
        return Promise.resolve({
          macroBadgePosition: {},
          macros: [],
          resolvedTheme: "dark",
          statuses: []
        });
      }
      return pending.promise;
    });
    const refreshReceipt = vi.fn(async () => undefined);
    Object.assign(binding, { refreshReceipt });
    (window as unknown as Record<string, unknown>).rionStudioMacroOverlay = binding;

    (0, eval)(await overlayRuntimeSource());
    await vi.waitFor(() => expect(listCount).toBe(1));
    const refreshId = "00000000-0000-4000-8000-000000000001";
    const refresh = overlayController().refreshFromNative(refreshId);
    await Promise.resolve();
    expect(refreshReceipt).not.toHaveBeenCalled();

    pending.resolve({
      macroBadgePosition: {},
      macros: [],
      resolvedTheme: "light",
      statuses: []
    });
    await refresh;
    expect(refreshReceipt).toHaveBeenCalledWith({
      inputContext: {
        documentInstanceId: "",
        revision: 1,
        target: "document"
      },
      refreshId,
      requestVersion: 2,
      status: "applied"
    });
    expect(document.querySelector<HTMLElement>("#rion-studio-macro-overlay-v62")
      ?.dataset.theme).toBe("light");
  });

  it("ignores a refresh response that settles after dispose", async () => {
    let resolveLateList!: (value: unknown) => void;
    let listCount = 0;
    const binding = vi.fn((request: OverlayRequest) => {
      if (request.type !== "list") return Promise.resolve({});
      listCount += 1;
      if (listCount === 1) {
        return Promise.resolve({ macroBadgePosition: {}, macros: [], resolvedTheme: "dark", statuses: [] });
      }
      return new Promise((resolve) => { resolveLateList = resolve; });
    });
    (window as unknown as Record<string, unknown>).rionStudioMacroOverlay = binding;

    (0, eval)(await overlayRuntimeSource());
    await vi.waitFor(() => expect(listCount).toBe(1));
    expect(document.querySelector("#rion-studio-macro-overlay-v62")).not.toBeNull();
    const controller = overlayController();
    const lateRefresh = controller.refresh();
    await vi.waitFor(() => expect(listCount).toBe(2));

    controller.dispose();
    expect(document.querySelector("#rion-studio-macro-overlay-v62")).toBeNull();
    resolveLateList({ macroBadgePosition: {}, macros: [], resolvedTheme: "light", statuses: [] });
    await lateRefresh;
    await Promise.resolve();

    expect(document.querySelector("#rion-studio-macro-overlay-v62")).toBeNull();
    expect(listCount).toBe(2);
  });

  it.each([
    ["windows", "canvas", "game"], ["macos", "canvas", "game"],
    ["windows", "input", "document"], ["macos", "input", "document"]
  ] as const)("refreshes exact input evidence after window blur on %s with %s", async (platform, tag, target) => {
    const binding = vi.fn(async () => ({
      macroBadgePosition: {}, macros: [], resolvedTheme: "dark", statuses: [], platform
    }));
    const refreshReceipt = vi.fn(async () => undefined);
    Object.assign(binding, { refreshReceipt });
    (window as unknown as Record<string, unknown>).rionStudioMacroOverlay = binding;
    const canvas = document.createElement(tag);
    canvas.tabIndex = 0;
    document.body.append(canvas);
    canvas.focus();
    (0, eval)(await overlayRuntimeSource());
    await overlayController().refresh();
    window.dispatchEvent(new Event("blur"));
    expect(document.activeElement).toBe(canvas);
    const refreshId = "00000000-0000-4000-8000-000000000002";
    await overlayController().refreshFromNative(refreshId);
    expect(refreshReceipt).toHaveBeenCalledWith(expect.objectContaining({
      refreshId, status: "applied", inputContext: expect.objectContaining({ target })
    }));
  });

  it("applies resolved themes to the isolated host and preserves the current theme on invalid input", async () => {
    let resolvedTheme = "dark";
    const binding = vi.fn(async () => ({
      macroBadgePosition: { horizontalAlign: "center", horizontalMarginPx: 8, topPx: 128 },
      macros: [],
      resolvedTheme,
      statuses: []
    }));
    (window as unknown as Record<string, unknown>).rionStudioMacroOverlay = binding;

    (0, eval)(await overlayRuntimeSource());
    await vi.waitFor(() => expect(binding).toHaveBeenCalledWith({ type: "list" }));

    const host = document.querySelector<HTMLElement>("#rion-studio-macro-overlay-v62");
    expect(host?.dataset.theme).toBe("dark");
    expect(host?.style.getPropertyValue("color-scheme")).toBe("dark");
    expect(host?.style.getPropertyPriority("color-scheme")).toBe("important");

    resolvedTheme = "light";
    await overlayController().refresh();
    expect(host?.dataset.theme).toBe("light");
    expect(host?.style.getPropertyValue("color-scheme")).toBe("light");

    resolvedTheme = "unsupported";
    await overlayController().refresh();
    expect(host?.dataset.theme).toBe("light");
    expect(host?.style.getPropertyValue("color-scheme")).toBe("light");
  });

  it("owns middle-button press and hold shortcuts without exposing them to the page", async () => {
    const canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    document.body.append(canvas);
    canvas.focus();
    let macros = [{
      activationMode: "press",
      enabled: true,
      id: "middle-press",
      name: "Middle press",
      steps: [],
      trigger: { alt: false, button: "middle", ctrl: true, meta: false, shift: false }
    }];
    const requests: OverlayRequest[] = [];
    const macroKeyObserved = vi.fn(async () => undefined);
    const binding = vi.fn(async (request: OverlayRequest) => {
      requests.push(request);
      return {
        macros,
        shortcutMacroIds: macros.map((macro) => macro.id),
        statuses: []
      };
    });
    Object.assign(binding, { macroKeyObserved });
    (window as unknown as Record<string, unknown>).rionStudioMacroOverlay = binding;

    (0, eval)(await overlayRuntimeSource());
    await vi.waitFor(() => expect(binding).toHaveBeenCalledWith({ type: "list" }));
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }));

    const pageEvents: string[] = [];
    for (const type of ["mousedown", "mouseup", "auxclick"]) {
      canvas.addEventListener(type, () => pageEvents.push(type));
    }
    canvas.dispatchEvent(new KeyboardEvent("keydown", {
      bubbles: true,
      code: "ControlLeft",
      ctrlKey: true
    }));
    expect(canvas.dispatchEvent(new MouseEvent("mousedown", {
      bubbles: true,
      button: 1,
      cancelable: true,
      ctrlKey: true
    }))).toBe(false);
    await vi.waitFor(() => expect(requests.some((request) =>
      request.type === "press" && request.macroId === "middle-press"
    )).toBe(true));
    expect(canvas.dispatchEvent(new MouseEvent("mouseup", {
      bubbles: true,
      button: 1,
      cancelable: true,
      ctrlKey: true
    }))).toBe(false);
    canvas.dispatchEvent(new KeyboardEvent("keyup", {
      bubbles: true,
      code: "ControlLeft"
    }));
    expect(requests.filter((request) =>
      request.type === "press" && request.macroId === "middle-press"
    )).toHaveLength(1);
    expect(canvas.dispatchEvent(new MouseEvent("auxclick", {
      bubbles: true,
      button: 1,
      cancelable: true
    }))).toBe(false);
    expect(pageEvents).toEqual([]);

    macros = [{
      activationMode: "hold",
      enabled: true,
      id: "middle-held",
      name: "Middle held",
      steps: [],
      trigger: { alt: false, button: "middle", ctrl: false, meta: false, shift: false }
    }];
    await overlayController().refresh();
    canvas.dispatchEvent(new MouseEvent("mousedown", {
      bubbles: true,
      button: 1,
      cancelable: true
    }));
    await vi.waitFor(() => expect(requests.some((request) =>
      request.type === "hold-start" && request.macroId === "middle-held"
    )).toBe(true));
    canvas.dispatchEvent(new MouseEvent("mouseup", {
      bubbles: true,
      button: 1,
      cancelable: true
    }));
    await vi.waitFor(() => expect(requests.some((request) =>
      request.type === "hold-release" && request.macroId === "middle-held"
    )).toBe(true));

    const holdStartCount = requests.filter((request) =>
      request.type === "hold-start" && request.macroId === "middle-held"
    ).length;
    canvas.dispatchEvent(new MouseEvent("mousedown", {
      bubbles: true,
      button: 1,
      cancelable: true
    }));
    canvas.dispatchEvent(new MouseEvent("mousedown", {
      bubbles: true,
      button: 1,
      buttons: 4,
      cancelable: true
    }));
    await vi.waitFor(() => expect(requests.filter((request) =>
      request.type === "hold-start" && request.macroId === "middle-held"
    )).toHaveLength(holdStartCount + 1));
    window.dispatchEvent(new Event("blur"));
    await vi.waitFor(() => expect(requests.filter((request) =>
      request.type === "hold-release" && request.macroId === "middle-held"
    )).toHaveLength(2));
    await Promise.resolve();

    pageEvents.length = 0;
    macros = [
      { ...macros[0], id: "middle-conflict-a" },
      { ...macros[0], id: "middle-conflict-b" }
    ];
    await overlayController().refresh();
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }));
    for (const type of ["mousedown", "mouseup", "auxclick"]) {
      canvas.dispatchEvent(new MouseEvent(type, {
        bubbles: true,
        button: 1,
        cancelable: true
      }));
    }
    expect(pageEvents).toEqual(["mousedown", "mouseup", "auxclick"]);

    pageEvents.length = 0;
    macros = [{
      ...macros[0],
      id: "middle-held",
      trigger: { alt: true, button: "middle", ctrl: false, meta: false, shift: false }
    }];
    await overlayController().refresh();
    expect(canvas.dispatchEvent(new MouseEvent("mousedown", {
      bubbles: true,
      button: 1,
      cancelable: true
    }))).toBe(true);
    expect(canvas.dispatchEvent(new MouseEvent("mouseup", {
      bubbles: true,
      button: 1,
      cancelable: true
    }))).toBe(true);
    expect(canvas.dispatchEvent(new MouseEvent("auxclick", {
      bubbles: true,
      button: 1,
      cancelable: true
    }))).toBe(true);
    expect(pageEvents).toEqual(["mousedown", "mouseup", "auxclick"]);

    pageEvents.length = 0;
    expect(overlayController().suppressNextMiddleButtonShortcut("automatic-middle")).toBe(true);
    canvas.dispatchEvent(new MouseEvent("mousedown", {
      bubbles: true,
      button: 1,
      cancelable: true
    }));
    canvas.dispatchEvent(new MouseEvent("mouseup", {
      bubbles: true,
      button: 1,
      cancelable: true
    }));
    canvas.dispatchEvent(new MouseEvent("auxclick", {
      bubbles: true,
      button: 1,
      cancelable: true
    }));
    await vi.waitFor(() => expect(macroKeyObserved).toHaveBeenCalledWith({
      code: "MouseMiddle",
      dispatchId: "automatic-middle",
      phase: "auxclick"
    }));
    expect(pageEvents).toEqual(["mousedown", "mouseup", "auxclick"]);
  });

  it.each([["back", 3], ["forward", 4]] as const)(
    "owns the %s side button when a macro uses it and leaves the other one to the page",
    async (triggerButton, button) => {
      const canvas = document.createElement("canvas");
      canvas.tabIndex = 0;
      document.body.append(canvas);
      canvas.focus();
      const macros = [{
        activationMode: "hold", enabled: true, id: "side", name: "Side", steps: [],
        trigger: { alt: false, button: triggerButton, ctrl: false, meta: false, shift: false }
      }];
      const requests: OverlayRequest[] = [];
      const binding = vi.fn(async (request: OverlayRequest) => {
        requests.push(request);
        return { macros, shortcutMacroIds: ["side"], statuses: [] };
      });
      (window as unknown as Record<string, unknown>).rionStudioMacroOverlay = binding;
      (0, eval)(await overlayRuntimeSource());
      await vi.waitFor(() => expect(binding).toHaveBeenCalledWith({ type: "list" }));
      canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }));
      const pageEvents: string[] = [];
      for (const type of ["mousedown", "mouseup", "auxclick"]) {
        canvas.addEventListener(type, (event) => pageEvents.push(`${type}:${(event as MouseEvent).button}`));
      }
      const dispatch = (type: string, value: number) =>
        canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, button: value, cancelable: true }));

      expect(dispatch("mousedown", button)).toBe(false);
      await vi.waitFor(() => expect(requests.some((request) => request.type === "hold-start")).toBe(true));
      const other = button === 3 ? 4 : 3;
      for (const type of ["mousedown", "mouseup", "auxclick"]) dispatch(type, other);
      expect(requests.some((request) => request.type === "hold-release")).toBe(false);
      expect(dispatch("mouseup", button)).toBe(false);
      expect(dispatch("auxclick", button)).toBe(false);
      await vi.waitFor(() => expect(requests.some((request) =>
        request.type === "hold-release" && request.macroId === "side"
      )).toBe(true));
      expect(pageEvents).toEqual([`mousedown:${other}`, `mouseup:${other}`, `auxclick:${other}`]);
    }
  );

  it("keeps the automatic middle-click guard for the middle button only", async () => {
    const canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    document.body.append(canvas);
    canvas.focus();
    const macros = [{
      activationMode: "press",
      enabled: true,
      id: "middle-press",
      name: "Middle press",
      steps: [],
      trigger: { alt: false, button: "middle", ctrl: false, meta: false, shift: false }
    }];
    const requests: OverlayRequest[] = [];
    const macroKeyObserved = vi.fn(async () => undefined);
    const binding = vi.fn(async (request: OverlayRequest) => {
      requests.push(request);
      return { macros, shortcutMacroIds: macros.map((macro) => macro.id), statuses: [] };
    });
    Object.assign(binding, { macroKeyObserved });
    (window as unknown as Record<string, unknown>).rionStudioMacroOverlay = binding;
    (0, eval)(await overlayRuntimeSource());
    await vi.waitFor(() => expect(binding).toHaveBeenCalledWith({ type: "list" }));
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }));
    const pageEvents: string[] = [];
    for (const type of ["mousedown", "mouseup", "auxclick"]) {
      canvas.addEventListener(type, (event) => pageEvents.push(`${type}:${(event as MouseEvent).button}`));
    }
    const dispatch = (type: string, button: number) =>
      canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, button, cancelable: true }));

    expect(overlayController().suppressNextMiddleButtonShortcut("automatic-middle")).toBe(true);
    // A physical left click and a right-button auxclick land before the
    // automatic middle click; they must neither advance nor settle the guard.
    dispatch("mousedown", 0);
    dispatch("mouseup", 0);
    dispatch("auxclick", 2);
    await Promise.resolve();
    expect(macroKeyObserved).not.toHaveBeenCalled();

    for (const type of ["mousedown", "mouseup", "auxclick"]) dispatch(type, 1);
    await vi.waitFor(() => expect(macroKeyObserved).toHaveBeenCalledWith({
      code: "MouseMiddle",
      dispatchId: "automatic-middle",
      phase: "auxclick"
    }));
    expect(macroKeyObserved).toHaveBeenCalledOnce();
    // The automatic middle click reached the page and did not run the shortcut.
    expect(requests.some((request) => request.type === "press")).toBe(false);
    expect(pageEvents).toEqual([
      "mousedown:0", "mouseup:0", "auxclick:2", "mousedown:1", "mouseup:1", "auxclick:1"
    ]);
  });

  it("keeps a held middle-button shortcut active across another button's click", async () => {
    const canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    document.body.append(canvas);
    canvas.focus();
    const macros = [{
      activationMode: "hold",
      enabled: true,
      id: "middle-held",
      name: "Middle held",
      steps: [],
      trigger: { alt: false, button: "middle", ctrl: false, meta: false, shift: false }
    }];
    const requests: OverlayRequest[] = [];
    const binding = vi.fn(async (request: OverlayRequest) => {
      requests.push(request);
      return { macros, shortcutMacroIds: macros.map((macro) => macro.id), statuses: [] };
    });
    Object.assign(binding, { macroKeyObserved: vi.fn(async () => undefined) });
    (window as unknown as Record<string, unknown>).rionStudioMacroOverlay = binding;
    (0, eval)(await overlayRuntimeSource());
    await vi.waitFor(() => expect(binding).toHaveBeenCalledWith({ type: "list" }));
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true }));
    const pageEvents: string[] = [];
    for (const type of ["mousedown", "mouseup"]) {
      canvas.addEventListener(type, (event) => pageEvents.push(`${type}:${(event as MouseEvent).button}`));
    }
    const holdReleases = () => requests.filter((request) =>
      request.type === "hold-release" && request.macroId === "middle-held"
    ).length;

    canvas.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 1, cancelable: true }));
    await vi.waitFor(() => expect(requests.some((request) =>
      request.type === "hold-start" && request.macroId === "middle-held"
    )).toBe(true));
    // A left click while the middle button is held is the game's input.
    expect(canvas.dispatchEvent(new MouseEvent("mousedown", {
      bubbles: true, button: 0, cancelable: true
    }))).toBe(true);
    expect(canvas.dispatchEvent(new MouseEvent("mouseup", {
      bubbles: true, button: 0, cancelable: true
    }))).toBe(true);
    await Promise.resolve();
    expect(holdReleases()).toBe(0);
    expect(pageEvents).toEqual(["mousedown:0", "mouseup:0"]);

    expect(canvas.dispatchEvent(new MouseEvent("mouseup", {
      bubbles: true, button: 1, cancelable: true
    }))).toBe(false);
    await vi.waitFor(() => expect(holdReleases()).toBe(1));
    expect(pageEvents).toEqual(["mousedown:0", "mouseup:0"]);
  });

  it("preserves coordinate, shortcut, hold-release, canvas, editable, and dense queue behavior", async () => {
    await installCoordinateModuleUrl();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const macros = [{
      activationMode: "press",
      enabled: true,
      id: "pressed",
      name: "Pressed",
      steps: [],
      trigger: { alt: false, code: "KeyA", ctrl: false, meta: false, shift: false }
    }, {
      activationMode: "hold",
      enabled: true,
      id: "held",
      name: "Held",
      steps: [],
      trigger: { alt: false, code: "KeyH", ctrl: false, meta: false, shift: false }
    }];
    const requests: OverlayRequest[] = [];
    let activePressActions = 0;
    let maximumActivePressActions = 0;
    const binding = vi.fn(async (request: OverlayRequest) => {
      requests.push(request);
      if (request.type === "coordinate-context") {
        return { appliedPageZoom: 1, surfaceGeneration: 4, topologyRevision: 9 };
      }
      if (request.type === "press") {
        activePressActions += 1;
        maximumActivePressActions = Math.max(
          maximumActivePressActions,
          activePressActions
        );
        await Promise.resolve();
        activePressActions -= 1;
      }
      return {
        language: "zh-TW",
        macroBadgePosition: { horizontalAlign: "center", horizontalMarginPx: 8, topPx: 128 },
        macros,
        statuses: []
      };
    });
    Object.assign(binding, { managedShortcutKeyPhase: async () => undefined });
    (window as unknown as Record<string, unknown>).rionStudioMacroOverlay = binding;

    (0, eval)(await overlayRuntimeSource());
    await vi.waitFor(() => expect(binding).toHaveBeenCalledWith({ type: "list" }));

    const host = document.querySelector<HTMLElement>("#rion-studio-macro-overlay-v62");
    const root = host?.shadowRoot;
    expect(root).toBeTruthy();

    root?.querySelector<HTMLElement>(".trigger")
      ?.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    root?.querySelector<HTMLElement>(".action-menu-item")?.click();
    await vi.waitFor(() => expect(root?.querySelector(".coordinate-picker")).not.toBeNull());
    const picker = root?.querySelector<HTMLElement>(".coordinate-picker");
    expect(picker?.hidden).toBe(false);
    picker?.dispatchEvent(new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      clientX: 200,
      clientY: 150
    }));
    await vi.waitFor(() => expect(requests.some((request) =>
      request.type === "copy-coordinate" && request.xPx === 200 && request.yPx === 150 &&
      request.xReferencePx === 200 && request.yReferencePx === 150 &&
      request.xPercent === 25 && request.yPercent === 25
    )).toBe(true));

    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    input.dispatchEvent(new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      code: "KeyA",
      key: "a"
    }));
    expect(requests.filter((request) => request.type === "press")).toHaveLength(0);

    const canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    document.body.append(canvas);
    canvas.focus();
    const arrow = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      code: "ArrowLeft",
      key: "ArrowLeft"
    });
    canvas.dispatchEvent(arrow);
    expect(arrow.defaultPrevented).toBe(true);

    window.dispatchEvent(new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      code: "KeyH",
      key: "h"
    }));
    window.dispatchEvent(new Event("blur"));
    await vi.waitFor(() => expect(requests.some((request) =>
      request.type === "hold-release" && request.macroId === "held"
    )).toBe(true));

    canvas.blur();
    for (let index = 0; index < 20; index += 1) {
      for (const type of ["keydown", "keyup"]) {
        window.dispatchEvent(new KeyboardEvent(type, {
          bubbles: true,
          cancelable: true,
          code: "KeyA",
          key: "a"
        }));
      }
    }
    await vi.waitFor(() => expect(
      requests.filter((request) => request.type === "press" && request.macroId === "pressed")
    ).toHaveLength(20));
    expect(maximumActivePressActions).toBe(1);

    const runtimeShortcut = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      code: "Tab",
      ctrlKey: true,
      key: "Tab"
    });
    window.dispatchEvent(runtimeShortcut);
    expect(runtimeShortcut.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(requests).toContainEqual({
      type: "runtime-tab-shortcut",
      direction: "next",
      modifierCodes: ["ControlLeft"]
    }));
  });

  it("replays changed iterations and refreshes completion, click, locale, position, and open state", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });

    const macro = {
      activationMode: "press",
      enabled: true,
      id: "loop",
      name: "Loop",
      repeat: { intervalMs: 250, type: "loop" },
      steps: [{
        anchor: "top-left",
        id: "click-1",
        type: "click",
        unit: "percent",
        xPercent: 25,
        yPercent: 50
      }],
      trigger: { alt: false, code: "KeyL", ctrl: true, meta: false, shift: false }
    };
    const startedAt = "2026-07-27T00:00:00.000Z";
    let presentation: {
      language: string;
      macroBadgePosition: {
        horizontalAlign: string;
        horizontalMarginPx: number;
        topPx: number;
      };
      macros: Array<Record<string, unknown>>;
      statuses: OverlayStatus[];
    } = {
      language: "en",
      macroBadgePosition: { horizontalAlign: "left", horizontalMarginPx: 8, topPx: 128 },
      macros: [macro],
      statuses: [{
        iteration: 0,
        macroId: macro.id,
        roleId: "role-a",
        startedAt,
        state: "running",
        updatedAt: startedAt
      }]
    };
    const requests: OverlayRequest[] = [];
    const binding = vi.fn(async (request: OverlayRequest) => {
      requests.push(request);
      return presentation;
    });
    const timing = vi.fn(async () => undefined);
    Object.assign(binding, { macroBadgeTiming: timing });
    (window as unknown as Record<string, unknown>).rionStudioMacroOverlay = binding;

    (0, eval)(await overlayRuntimeSource());
    await vi.waitFor(() => expect(binding).toHaveBeenCalledWith({ type: "list" }));

    const root = document
      .querySelector<HTMLElement>("#rion-studio-macro-overlay-v62")
      ?.shadowRoot;
    expect(root).toBeTruthy();
    const activeBadges = root?.querySelector<HTMLElement>(".active-badges");
    const initialBadge = root?.querySelector<HTMLElement>(".active-badge");
    expect(initialBadge?.dataset.iteration).toBe("0");
    expect(initialBadge?.classList.contains("is-iteration-flash")).toBe(false);

    presentation = {
      ...presentation,
      statuses: [{
        iteration: 1,
        macroId: macro.id,
        roleId: "role-a",
        startedAt,
        state: "running",
        updatedAt: "2026-07-27T00:00:00.250Z"
      }]
    };
    await overlayController().refresh();
    const changedBadge = root?.querySelector<HTMLElement>(".active-badge");
    expect(changedBadge).not.toBe(initialBadge);
    expect(changedBadge?.dataset.iteration).toBe("1");
    expect(changedBadge?.classList.contains("is-iteration-flash")).toBe(true);
    await vi.waitFor(() => expect(timing).toHaveBeenCalledWith(expect.objectContaining({
      iteration: 1,
      macroId: macro.id,
      phase: "webviewResponse",
      startedAt
    })));

    const animationStart = new Event("animationstart", { bubbles: true });
    Object.defineProperties(animationStart, {
      animationName: { value: "active-badge-border-flash" },
      elapsedTime: { value: 0 },
      pseudoElement: { value: "::after" }
    });
    changedBadge?.dispatchEvent(animationStart);
    await vi.waitFor(() => expect(timing).toHaveBeenCalledWith(expect.objectContaining({
      iteration: 1,
      macroId: macro.id,
      phase: "animationStart",
      startedAt
    })));

    await overlayController().refresh();
    expect(root?.querySelector(".active-badge")).toBe(changedBadge);

    presentation = { ...presentation, statuses: [] };
    await overlayController().refresh();
    expect(root?.querySelector(".active-badge")).toBeNull();
    expect(activeBadges?.hidden).toBe(true);

    presentation = {
      language: "zh-TW",
      macroBadgePosition: { horizontalAlign: "right", horizontalMarginPx: 16, topPx: 64 },
      macros: [{ ...macro, name: "點擊循環" }],
      statuses: [{
        iteration: 0,
        lastClick: { sequence: 1, stepId: "click-1" },
        macroId: macro.id,
        roleId: "role-a",
        startedAt: "2026-07-27T00:00:01.000Z",
        state: "running",
        updatedAt: "2026-07-27T00:00:01.000Z"
      }]
    };
    await overlayController().refresh();
    expect(activeBadges?.style.top).toBe("64px");
    expect(activeBadges?.style.left).toBe("auto");
    expect(activeBadges?.style.right).toBe("16px");
    expect(root?.querySelector(".active-badge-name")?.textContent).toBe("點擊循環");
    expect(root?.querySelector(".click-marker")?.classList.contains("is-click-flash")).toBe(true);
    expect(root?.querySelector(".trigger")?.getAttribute("title"))
      .toBe("開啟 Rion Studio 巨集 (Ctrl+Shift+M)\n拖曳可移動位置");

    root?.querySelector<HTMLElement>(".trigger")?.click();
    await vi.waitFor(() => expect(requests.some((request) => request.type === "open")).toBe(true));
  });
});
