// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WindowsRuntimeHostProjection } from
  "../src/shared/windowsRuntimeHost";

const windowId = "10000000-0000-4000-8000-000000000001";
const targetWindowId = "10000000-0000-4000-8000-000000000002";
const firstTabId = "20000000-0000-4000-8000-000000000001";
const secondTabId = "20000000-0000-4000-8000-000000000002";

function pointer(
  type: string,
  input: Readonly<{ button?: number; clientX: number; clientY?: number }>
): PointerEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    button: input.button ?? 0,
    clientX: input.clientX,
    clientY: input.clientY ?? 10
  });
  Object.defineProperties(event, {
    isPrimary: { value: true },
    pointerId: { value: 7 }
  });
  return event as PointerEvent;
}

describe("Windows runtime-host renderer", () => {
  beforeEach(() => {
    vi.resetModules();
    document.body.innerHTML = `
      <header data-runtime-toolbar>
        <img data-runtime-brand src="/src/assets/app-icon.png" alt="" aria-hidden="true" />
        <span data-runtime-window-name hidden></span>
        <div data-runtime-tabs></div>
        <button type="button" data-runtime-fullscreen></button>
        <div data-runtime-window-controls></div>
      </header>
      <div data-runtime-reveal-edge></div>
      <div data-runtime-workspace-dividers></div>
    `;
  });

  it("renders only visible tabs and submits real drag/menu actions", async () => {
    const submit = vi.fn();
    let project!: (projection: WindowsRuntimeHostProjection) => void;
    Object.assign(window, {
      rionStudioWindowsRuntimeHost: {
        onProjection: (listener: typeof project) => {
          project = listener;
          return () => undefined;
        },
        submit
      }
    });
    const captured = new Set<number>();
    HTMLElement.prototype.setPointerCapture = vi.fn((pointerId: number) => {
      captured.add(pointerId);
    });
    HTMLElement.prototype.hasPointerCapture = vi.fn((pointerId: number) =>
      captured.has(pointerId)
    );
    HTMLElement.prototype.releasePointerCapture = vi.fn((pointerId: number) => {
      captured.delete(pointerId);
    });

    await import("../src/renderer/src/runtime-windows-host");
    project({
      activeTabId: firstTabId,
      alwaysShowToolbarInFullScreen: false,
      contentBounds: { height: 600, width: 900, x: 0, y: 40 },
      fullscreen: false,
      lifecycleEpoch: 4,
      moveTargets: [{
        name: "Target Window",
        windowGeneration: 3,
        windowId: targetWindowId
      }],
      projectionRevision: 5,
      tabs: [
        {
          active: true,
          audioMuted: false,
          hidden: false,
          name: "First",
          phase: "ready",
          tabId: firstTabId
        },
        {
          active: false,
          audioMuted: false,
          hidden: false,
          name: "Second",
          phase: "ready",
          tabId: secondTabId
        },
        {
          active: false,
          audioMuted: false,
          hidden: true,
          name: "Hidden",
          phase: "dormant",
          tabId: "20000000-0000-4000-8000-000000000003"
        }
      ],
      toolbarVisible: true,
      topologyRevision: 8,
      windowGeneration: 2,
      windowId,
      windowMaximized: false,
      windowName: "Raid Window",
      workspaceDividers: [{
        attemptGeneration: "attempt-1",
        axis: "vertical",
        bounds: { height: 600, width: 12, x: 444, y: 40 },
        dividerIndex: 0,
        tabId: firstTabId,
        visible: true
      }]
    });

    const dividerLayer = document.querySelector<HTMLElement>(
      "[data-runtime-workspace-dividers]"
    )!;
    const divider = document.querySelector<HTMLButtonElement>(
      "button.runtime-workspace-divider:not([hidden])"
    )!;
    divider.dispatchEvent(pointer("pointerdown", { clientX: 450 }));
    divider.dispatchEvent(pointer("pointermove", { clientX: 522 }));
    expect(dividerLayer.dataset.dragging).toBe("true");
    expect(divider.dataset.dragging).toBe("true");
    dividerLayer.dispatchEvent(pointer("pointerup", { clientX: 522 }));
    expect(dividerLayer.dataset.dragging).toBe("false");
    expect(divider.dataset.dragging).toBe("false");
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({
      phase: "end",
      pointerSequence: 3,
      type: "workspaceDividerPointer"
    }));

    const items = [...document.querySelectorAll<HTMLElement>(".runtime-tab")];
    expect(items.map((item) => item.dataset.tabId)).toEqual([
      firstTabId,
      secondTabId
    ]);
    items[0]!.getBoundingClientRect = () => ({
      bottom: 30,
      height: 30,
      left: 0,
      right: 100,
      toJSON: () => undefined,
      top: 0,
      width: 100,
      x: 0,
      y: 0
    });
    items[1]!.getBoundingClientRect = () => ({
      bottom: 30,
      height: 30,
      left: 100,
      right: 200,
      toJSON: () => undefined,
      top: 0,
      width: 100,
      x: 100,
      y: 0
    });
    const second = document.querySelector<HTMLElement>(
      `[data-runtime-tab-activate][data-tab-id='${secondTabId}']`
    )!;
    second.dispatchEvent(pointer("pointerdown", { clientX: 150 }));
    second.dispatchEvent(pointer("pointermove", { clientX: 10 }));
    second.dispatchEvent(pointer("pointerup", { clientX: 10 }));
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({
      ratio: { x: 0.5, y: 1 / 3 },
      tabId: secondTabId,
      type: "tabDragStart"
    }));

    items[0]!.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true,
      clientX: 20,
      clientY: 20
    }));
    expect(submit).toHaveBeenLastCalledWith({ type: "openTabMenu", projectionRevision: 5, tabId: firstTabId, windowId });
    expect(document.querySelector("[data-runtime-tab-menu]")).toBeNull();
    document.querySelector<HTMLButtonElement>("[data-runtime-toolbar-action='openLauncher']")!.click();
    expect(submit).toHaveBeenLastCalledWith({ type: "openLauncher", projectionRevision: 5, windowId });
    expect(document.documentElement.dataset.runtimeLifecycleEpoch).toBe("4");
    expect(document.documentElement.dataset.runtimeResizeEventCount).toBe("0");
  });

  it("commits a moved divider when native content takes pointer capture", async () => {
    const submit = vi.fn();
    let project!: (projection: WindowsRuntimeHostProjection) => void;
    Object.assign(window, {
      rionStudioWindowsRuntimeHost: {
        onProjection: (listener: typeof project) => {
          project = listener;
          return () => undefined;
        },
        submit
      }
    });
    const captured = new Set<number>();
    HTMLElement.prototype.setPointerCapture = vi.fn((pointerId: number) => {
      captured.add(pointerId);
    });
    HTMLElement.prototype.hasPointerCapture = vi.fn((pointerId: number) =>
      captured.has(pointerId)
    );
    HTMLElement.prototype.releasePointerCapture = vi.fn((pointerId: number) => {
      captured.delete(pointerId);
    });

    await import("../src/renderer/src/runtime-windows-host");
    project({
      activeTabId: firstTabId,
      alwaysShowToolbarInFullScreen: false,
      contentBounds: { height: 600, width: 900, x: 0, y: 40 },
      fullscreen: false,
      lifecycleEpoch: 4,
      moveTargets: [],
      projectionRevision: 5,
      tabs: [{
        active: true,
        audioMuted: false,
        hidden: false,
        name: "First",
        phase: "ready",
        tabId: firstTabId
      }],
      toolbarVisible: true,
      topologyRevision: 8,
      windowGeneration: 2,
      windowId,
      windowMaximized: false,
      windowName: "Raid Window",
      workspaceDividers: [{
        attemptGeneration: "attempt-1",
        axis: "vertical",
        bounds: { height: 600, width: 12, x: 444, y: 40 },
        dividerIndex: 0,
        tabId: firstTabId,
        visible: true
      }]
    });

    const divider = document.querySelector<HTMLButtonElement>(
      "button.runtime-workspace-divider:not([hidden])"
    )!;
    divider.dispatchEvent(pointer("pointerdown", { clientX: 450 }));
    divider.dispatchEvent(pointer("pointercancel", { clientX: 450 }));
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({
      phase: "cancel",
      pointerSequence: 2
    }));

    divider.dispatchEvent(pointer("pointerdown", { clientX: 450 }));
    divider.dispatchEvent(pointer("pointermove", { clientX: 522 }));
    divider.dispatchEvent(pointer("lostpointercapture", { clientX: 522 }));
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({
      phase: "end",
      pointerSequence: 3
    }));

    submit.mockClear();
    divider.dispatchEvent(pointer("pointerdown", { clientX: 450 }));
    divider.dispatchEvent(pointer("lostpointercapture", { clientX: 642 }));
    expect(submit.mock.calls.map(([command]) => command)).toEqual([
      expect.objectContaining({ phase: "start", pointerSequence: 1 }),
      expect.objectContaining({
        phase: "move",
        pointerSequence: 2,
        requestedPosition: 642 / 900
      }),
      expect.objectContaining({ phase: "end", pointerSequence: 3 })
    ]);
  });
  it("shows the Game Window name and keeps glyph window controls clickable", async () => {
    document.body.innerHTML = `
      <header data-runtime-toolbar>
        <img data-runtime-brand src="/src/assets/app-icon.png" alt="" aria-hidden="true" />
        <span data-runtime-window-name hidden></span>
        <div data-runtime-tabs></div>
        <button type="button" data-runtime-fullscreen></button>
        <div data-runtime-window-controls>
          <button type="button" data-window-command="minimizeWindow">
            <svg aria-hidden="true" viewBox="0 0 16 16"><path d="M3 8.5h10" /></svg>
          </button>
          <button type="button" data-window-command="toggleMaximizeWindow"></button>
        </div>
      </header>
      <div data-runtime-reveal-edge></div>
      <div data-runtime-workspace-dividers></div>
    `;
    const submit = vi.fn();
    let project!: (projection: WindowsRuntimeHostProjection) => void;
    Object.assign(window, { rionStudioWindowsRuntimeHost: {
      onProjection: (listener: typeof project) => { project = listener; return () => undefined; },
      submit
    } });
    await import("../src/renderer/src/runtime-windows-host");
    const value: WindowsRuntimeHostProjection = {
      windowId, windowMaximized: false, windowName: "Raid Window", activeTabId: null,
      alwaysShowToolbarInFullScreen: false,
      contentBounds: { height: 600, width: 900, x: 0, y: 40 },
      fullscreen: false, lifecycleEpoch: 4, moveTargets: [], projectionRevision: 5,
      tabs: [], toolbarVisible: true, topologyRevision: 8, windowGeneration: 2,
      workspaceDividers: []
    };
    const name = document.querySelector<HTMLElement>("[data-runtime-window-name]")!;
    const brand = document.querySelector<HTMLElement>("[data-runtime-brand]")!;
    const tabRow = document.querySelector<HTMLElement>("[data-runtime-tabs]")!;

    project(value);
    const fullscreen = document.querySelector<HTMLButtonElement>("[data-runtime-fullscreen]")!;
    expect(fullscreen.getAttribute("aria-label")).toBe("Enter full screen");
    fullscreen.click();
    expect(submit).toHaveBeenLastCalledWith({ type: "toggleFullscreen", projectionRevision: 5, windowId });
    project({ ...value, fullscreen: true, projectionRevision: 6 });
    expect(fullscreen.getAttribute("aria-label")).toBe("Exit full screen");
    expect(fullscreen.getAttribute("aria-pressed")).toBe("true");
    fullscreen.click();
    expect(submit).toHaveBeenLastCalledWith({ type: "toggleFullscreen", projectionRevision: 6, windowId });
    project(value);
    expect(name.textContent).toBe("Raid Window");
    const maximize = document.querySelector<HTMLButtonElement>("[data-window-command='toggleMaximizeWindow']")!;
    expect(maximize.getAttribute("aria-label")).toBe("Maximize window");
    project({ ...value, fullscreen: true });
    expect(maximize.getAttribute("aria-label")).toBe("Restore window");
    maximize.click();
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ type: "toggleMaximizeWindow", windowId }));
    expect(name.hidden).toBe(false);
    expect(brand.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy();
    expect(name.compareDocumentPosition(tabRow) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy();
    project({ ...value, appearance: { language: "zh-TW", theme: "dark" }, alwaysHideTabCloseButton: true,
      tabs: [{ active: true, audioMuted: true, hidden: false, name: "Role", tabId: firstTabId, phase: "ready" }] });
    expect(document.documentElement.lang).toBe("zh-TW");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.querySelector<HTMLButtonElement>("[data-runtime-tab-close]")!.hidden).toBe(true);
    expect(document.querySelector("[data-runtime-toolbar-action='openLauncher']")!.getAttribute("aria-label")).toBe("開啟角色或工作區");
    expect(document.querySelector(".runtime-tab-muted")!.getAttribute("aria-label")).toBe("分頁已靜音");

    // An unnamed window carries no label, so the bar must not reserve its row.
    project({ ...value, windowName: "", projectionRevision: 6 });
    expect(name.textContent).toBe("");
    expect(name.hidden).toBe(true);

    document.querySelector<SVGElement>("[data-window-command] svg")!
      .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({
      type: "minimizeWindow", windowId
    }));
  });
  it("retains the active tab across unchanged projections for a later native resize", async () => {
    let project!: (projection: WindowsRuntimeHostProjection) => void;
    Object.assign(window, { rionStudioWindowsRuntimeHost: {
      onProjection: (listener: typeof project) => { project = listener; return () => undefined; },
      submit: vi.fn()
    } });
    await import("../src/renderer/src/runtime-windows-host");
    const value: WindowsRuntimeHostProjection = {
      windowId, windowMaximized: false, windowName: "", activeTabId: firstTabId,
      alwaysShowToolbarInFullScreen: false,
      contentBounds: { height: 600, width: 900, x: 0, y: 40 },
      fullscreen: false, lifecycleEpoch: 4, moveTargets: [], projectionRevision: 5,
      tabs: [{ tabId: firstTabId, name: "Selected", active: true, hidden: false,
        audioMuted: false, phase: "ready" }],
      toolbarVisible: true, topologyRevision: 8, windowGeneration: 2, workspaceDividers: []
    };
    project(value);
    project({ ...value, projectionRevision: 6 });
    const tabs = document.querySelector<HTMLElement>("[data-runtime-tabs]")!;
    Object.defineProperties(tabs, { clientWidth: { value: 300 }, scrollWidth: { value: 600 } });
    tabs.getBoundingClientRect = () => new DOMRect(0, 0, 300, 30);
    (tabs.firstElementChild as HTMLElement).getBoundingClientRect = () => new DOMRect(400 - tabs.scrollLeft, 0, 200, 30);
    window.dispatchEvent(new Event("resize"));
    expect(tabs.scrollLeft).toBe(300);
  });

  it("keeps keyboard focus on the same tab control when a projection rebuilds the strip", async () => {
    let project!: (projection: WindowsRuntimeHostProjection) => void;
    Object.assign(window, { rionStudioWindowsRuntimeHost: {
      onProjection: (listener: typeof project) => { project = listener; return () => undefined; },
      submit: vi.fn()
    } });
    await import("../src/renderer/src/runtime-windows-host");
    const value: WindowsRuntimeHostProjection = {
      windowId, windowMaximized: false, windowName: "", activeTabId: firstTabId,
      alwaysShowToolbarInFullScreen: false,
      contentBounds: { height: 600, width: 900, x: 0, y: 40 },
      fullscreen: false, lifecycleEpoch: 4, moveTargets: [], projectionRevision: 5,
      tabs: [
        { tabId: firstTabId, name: "First", active: true, hidden: false, audioMuted: false, phase: "ready" },
        { tabId: secondTabId, name: "Second", active: false, hidden: false, audioMuted: false, phase: "ready" }
      ],
      toolbarVisible: true, topologyRevision: 8, windowGeneration: 2, workspaceDividers: []
    };
    project(value);
    const control = (tabId: string, kind: "activate" | "close") => document.querySelector<HTMLElement>(
      `[data-runtime-tab-${kind}][data-tab-id="${tabId}"]`
    )!;
    control(secondTabId, "activate").focus();
    project({ ...value, projectionRevision: 6, tabs: value.tabs.map((tab) => ({ ...tab, phase: "loading" as const })) });
    expect(document.activeElement).toBe(control(secondTabId, "activate"));

    control(firstTabId, "close").focus();
    project({ ...value, projectionRevision: 7 });
    expect(document.activeElement).toBe(control(firstTabId, "close"));

    // A layout-only projection keeps the pressed controls instead of replacing them.
    const close = control(secondTabId, "close");
    project({ ...value, projectionRevision: 8, contentBounds: { height: 500, width: 800, x: 0, y: 40 } });
    expect(close.isConnected).toBe(true);
    expect(control(secondTabId, "close")).toBe(close);
    project({ ...value, projectionRevision: 9, tabs: value.tabs.map((tab) => ({ ...tab, name: `${tab.name} 2` })) });
    expect(close.isConnected).toBe(false);
  });

  it("slides tabs from their painted slots when Core commits a new order", async () => {
    const submit = vi.fn();
    let project!: (projection: WindowsRuntimeHostProjection) => void;
    Object.assign(window, { rionStudioWindowsRuntimeHost: {
      onProjection: (listener: typeof project) => { project = listener; return () => undefined; },
      submit
    } });
    const animate = vi.fn(() => ({}) as Animation);
    const restore = {
      rect: HTMLElement.prototype.getBoundingClientRect,
      animate: HTMLElement.prototype.animate,
      animations: HTMLElement.prototype.getAnimations
    };
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const index = this.classList.contains("runtime-tab") ? [...this.parentElement!.children].indexOf(this) : 0;
      return new DOMRect(index * 180, 0, 180, 30);
    };
    HTMLElement.prototype.animate = animate as unknown as HTMLElement["animate"];
    HTMLElement.prototype.getAnimations = () => [];
    try {
      await import("../src/renderer/src/runtime-windows-host");
      const tab = (tabId: string, name: string) =>
        ({ tabId, name, active: tabId === firstTabId, hidden: false, audioMuted: false, phase: "ready" as const });
      const value: WindowsRuntimeHostProjection = {
        windowId, windowMaximized: false, windowName: "", activeTabId: firstTabId,
        alwaysShowToolbarInFullScreen: false,
        contentBounds: { height: 600, width: 900, x: 0, y: 40 },
        fullscreen: false, lifecycleEpoch: 4, moveTargets: [], projectionRevision: 5,
        tabs: [tab(firstTabId, "First"), tab(secondTabId, "Second")],
        toolbarVisible: true, topologyRevision: 8, windowGeneration: 2, workspaceDividers: []
      };
      project(value);
      expect(animate).not.toHaveBeenCalled();
      submit.mockClear();
      project({ ...value, projectionRevision: 6, tabs: [tab(secondTabId, "Second"), tab(firstTabId, "First")] });
      const slides = new Map(animate.mock.calls.map((call, index) => [
        (animate.mock.contexts[index] as HTMLElement).dataset.tabId,
        (call as unknown as [Keyframe[]])[0][0]!.transform
      ]));
      expect(slides).toEqual(new Map([[secondTabId, "translateX(180px)"], [firstTabId, "translateX(-180px)"]]));
      expect(submit.mock.calls.every(([command]) => command.type === "tabDragGeometry")).toBe(true);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = restore.rect;
      HTMLElement.prototype.animate = restore.animate;
      HTMLElement.prototype.getAnimations = restore.animations;
    }
  });

  it("submits hover chrome only when fullscreen presentation can change", async () => {
    const submit = vi.fn();
    let project!: (projection: WindowsRuntimeHostProjection) => void;
    Object.assign(window, { rionStudioWindowsRuntimeHost: {
      onProjection: (listener: typeof project) => { project = listener; return () => undefined; },
      submit
    } });
    await import("../src/renderer/src/runtime-windows-host");
    const value: WindowsRuntimeHostProjection = {
      windowId, windowMaximized: false, windowName: "", activeTabId: firstTabId,
      alwaysShowToolbarInFullScreen: false,
      contentBounds: { height: 600, width: 900, x: 0, y: 40 },
      fullscreen: false, lifecycleEpoch: 4, moveTargets: [], projectionRevision: 5,
      tabs: [], toolbarVisible: true, topologyRevision: 8, windowGeneration: 2,
      workspaceDividers: []
    };
    const leave = () => document.querySelector("[data-runtime-toolbar]")!
      .dispatchEvent(new Event("pointerleave"));
    const enter = () => document.querySelector("[data-runtime-reveal-edge]")!
      .dispatchEvent(new Event("pointerenter"));
    project(value);
    submit.mockClear();
    leave(); enter();
    expect(submit.mock.calls.filter(([c]) => c.type !== "tabDragGeometry")).toHaveLength(0);
    project({ ...value, fullscreen: true, alwaysShowToolbarInFullScreen: true });
    leave(); enter();
    expect(submit.mock.calls.filter(([c]) => c.type !== "tabDragGeometry")).toHaveLength(0);
    project({ ...value, fullscreen: true });
    leave();
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ type: "hideToolbar" }));
    project({ ...value, fullscreen: true, toolbarVisible: false });
    enter();
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ type: "revealToolbar" }));
  });

  it("keeps a failed slot's Retry control across projections that leave the slot unchanged", async () => {
    const submit = vi.fn();
    let project!: (projection: WindowsRuntimeHostProjection) => void;
    Object.assign(window, { rionStudioWindowsRuntimeHost: {
      onProjection: (listener: typeof project) => { project = listener; return () => undefined; },
      submit
    } });
    await import("../src/renderer/src/runtime-windows-host");
    const record = {
      tabId: firstTabId, slotId: "slot-1", surfaceId: "surface-1", windowId,
      attemptGeneration: "attempt-1", loadId: "load-1", windowGeneration: 2, ownerGeneration: 1,
      surfaceGeneration: 1, revision: 3, phase: "failed" as const, retryable: true,
      failureLabel: "Unable to load", retryLabel: "Retry"
    };
    const value: WindowsRuntimeHostProjection = {
      windowId, windowMaximized: false, windowName: "", activeTabId: firstTabId,
      alwaysShowToolbarInFullScreen: false,
      contentBounds: { height: 600, width: 900, x: 0, y: 40 },
      fullscreen: false, lifecycleEpoch: 4, moveTargets: [], projectionRevision: 5,
      tabs: [], toolbarVisible: true, topologyRevision: 8, windowGeneration: 2,
      workspaceDividers: [],
      workspaceSlotLoads: [{ record, bounds: { x: 0, y: 40, width: 450, height: 600 }, visible: true }]
    };
    const retryButton = () => document.querySelector<HTMLButtonElement>(
      "[data-workspace-slot-status='slot-1'] button"
    )!;

    project(value);
    const retry = retryButton();
    retry.focus();
    project({ ...value, projectionRevision: 6,
      workspaceSlotLoads: [{ record, bounds: { x: 0, y: 40, width: 400, height: 560 }, visible: true }] });

    expect(retryButton()).toBe(retry);
    expect(document.activeElement).toBe(retry);
    expect(retry.closest<HTMLElement>("[data-workspace-slot-status]")!.style.width).toBe("400px");
    retry.click();
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({
      type: "retryWorkspaceSlot", projectionRevision: 6, record
    }));
    // A pressed Retry stays disabled until Core changes the slot's record.
    project({ ...value, projectionRevision: 7 });
    expect(retryButton().disabled).toBe(true);
    project({ ...value, projectionRevision: 8,
      workspaceSlotLoads: [{ record: { ...record, revision: 4, phase: "loading" }, bounds: value.workspaceSlotLoads![0].bounds, visible: true }] });
    expect(retryButton()).toBeNull();
    expect(document.querySelector("[data-workspace-slot-status='slot-1']")!.getAttribute("data-phase")).toBe("loading");
    project({ ...value, projectionRevision: 9, workspaceSlotLoads: [] });
    expect(document.querySelector("[data-workspace-slot-status]")).toBeNull();
  });

  it("announces a failed or degraded tab in the projection's language", async () => {
    let project!: (projection: WindowsRuntimeHostProjection) => void;
    Object.assign(window, { rionStudioWindowsRuntimeHost: {
      onProjection: (listener: typeof project) => { project = listener; return () => undefined; },
      submit: vi.fn()
    } });
    await import("../src/renderer/src/runtime-windows-host");
    project({
      windowId, windowMaximized: false, windowName: "", activeTabId: firstTabId,
      alwaysShowToolbarInFullScreen: false, appearance: { language: "zh-TW", theme: "light" },
      contentBounds: { height: 600, width: 900, x: 0, y: 40 },
      fullscreen: false, lifecycleEpoch: 4, moveTargets: [], projectionRevision: 5,
      tabs: [
        { tabId: firstTabId, name: "角色A", active: true, hidden: false, audioMuted: false, phase: "failed" },
        { tabId: secondTabId, name: "角色B", active: false, hidden: false, audioMuted: false, phase: "degraded" }
      ],
      toolbarVisible: true, topologyRevision: 8, windowGeneration: 2, workspaceDividers: []
    });

    const labels = [...document.querySelectorAll("[data-runtime-tab-status]")]
      .map((status) => status.getAttribute("aria-label"));
    expect(labels).toEqual(["角色A, 無法啟動分頁。選取以重試。", "角色B, 部分功能目前無法使用。"]);
  });
});
