// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ConfirmationProvider } from "../src/renderer/src/components/ConfirmationDialog";
import WorkspaceEditorRoute from "../src/renderer/src/features/workspaces/WorkspaceModal";
import { mergeWorkspaceRuntimeOverrides } from "../src/renderer/src/features/workspaces/workspaceLayoutUtils";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import type { Game, LaunchWorkspace, Role } from "../src/shared/types";
import { workspaceLayoutTemplates } from "../src/shared/workspaceLayout";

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
    scrollIntoView: {
      configurable: true,
      value: () => undefined
    },
    setPointerCapture: {
      configurable: true,
      value: () => undefined
    }
  });
  vi.stubGlobal("ResizeObserver", class ResizeObserver {
    disconnect(): void {}
    observe(): void {}
    unobserve(): void {}
  });
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: vi.fn()
  });
});

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.platform;
  vi.mocked(document.elementFromPoint).mockReset();
});
afterAll(() => vi.unstubAllGlobals());

describe("workspace editor role picker layout", () => {
  it("selects Website as a setting-free Rion portal slot", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const router = createMemoryRouter(
      [{
        path: "/workspaces/:id/edit",
        element: (
          <WorkspaceEditorRoute
            games={[game()]}
            isSaving={false}
            roles={[role(1), role(2)]}
            statusByRole={new Map()}
            t={t}
            workspaces={[workspace()]}
            onSave={onSave}
          />
        )
      }],
      { initialEntries: ["/workspaces/workspace-1/edit"] }
    );
    const { container } = render(
      <ConfirmationProvider>
        <RouterProvider router={router} />
      </ConfirmationProvider>
    );

    await user.click(screen.getByRole("combobox", { name: "Content type" }));
    await user.click(screen.getByRole("option", { name: "Website" }));
    const firstSlot = container.querySelector<HTMLElement>("[data-workspace-slot-index='0']");
    if (!firstSlot) throw new Error("Expected the selected workspace slot.");
    expect(screen.queryByRole("combobox", { name: "Popular sites" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Display name" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Start URL" })).toBeNull();
    expect(firstSlot.textContent).toContain("Rion portal");
    expect(firstSlot.textContent).toContain("At the Rion entrance");
    expect(container.querySelector("[data-workspace-role-scroll]")).toBeNull();
    expect(firstSlot.getAttribute("data-workspace-web-url")).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].slots[0]).toEqual({
      id: "slot-1",
      rect: { x: 0, y: 0, width: 0.5, height: 1 },
      web: {}
    });
    expect(onSave.mock.calls[0][0].slots[0]).not.toHaveProperty("roleId");
  });

  it("fills a Role slot only with an unassigned role and otherwise asks for a choice", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const selectedWorkspace = workspace();
    selectedWorkspace.template = "three_columns";
    selectedWorkspace.slots = [
      { id: "slot-1", roleId: "role-1", rect: { x: 0, y: 0, width: 1 / 3, height: 1 } },
      { id: "slot-2", roleId: "role-2", rect: { x: 1 / 3, y: 0, width: 1 / 3, height: 1 } },
      { id: "slot-3", rect: { x: 2 / 3, y: 0, width: 1 / 3, height: 1 } }
    ];
    const router = createMemoryRouter(
      [{
        path: "/workspaces/:id/edit",
        element: (
          <WorkspaceEditorRoute
            games={[game()]}
            isSaving={false}
            roles={[role(1), role(2)]}
            statusByRole={new Map()}
            t={t}
            workspaces={[selectedWorkspace]}
            onSave={onSave}
          />
        )
      }],
      { initialEntries: ["/workspaces/workspace-1/edit"] }
    );
    const { container } = render(
      <ConfirmationProvider>
        <RouterProvider router={router} />
      </ConfirmationProvider>
    );

    fireEvent.click(container.querySelector<HTMLElement>("[data-workspace-slot-index='2']")!);
    await user.click(screen.getByRole("combobox", { name: "Content type" }));
    await user.click(screen.getByRole("option", { name: "Role" }));
    expect(container.querySelector("[data-workspace-role-scroll]")).not.toBeNull();
    expect(container.querySelector("[data-workspace-slot-index='0']")?.textContent).toContain("Role 1");
    expect(container.querySelector("[data-workspace-slot-index='2']")?.textContent).not.toContain("Role 1");

    fireEvent.click(container.querySelector<HTMLElement>("[data-workspace-role-id='role-2']")!);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].slots.map((slot: LaunchWorkspace["slots"][number]) => slot.roleId ?? null))
      .toEqual(["role-1", null, "role-2"]);
  });

  it("shows a saved last hostname as read-only slot state", () => {
    const selectedWorkspace = workspace();
    selectedWorkspace.slots[0] = {
      id: "slot-1",
      rect: { x: 0, y: 0, width: 0.5, height: 1 },
      web: { lastUrl: "https://studio.youtube.com/channel/test" }
    };
    const router = createMemoryRouter(
      [{
        path: "/workspaces/:id/edit",
        element: (
          <WorkspaceEditorRoute
            games={[game()]}
            isSaving={false}
            roles={[role(1), role(2)]}
            statusByRole={new Map()}
            t={t}
            workspaces={[selectedWorkspace]}
            onSave={vi.fn()}
          />
        )
      }],
      { initialEntries: ["/workspaces/workspace-1/edit"] }
    );
    const { container } = render(
      <ConfirmationProvider>
        <RouterProvider router={router} />
      </ConfirmationProvider>
    );

    const firstSlot = container.querySelector<HTMLElement>("[data-workspace-slot-index='0']");
    if (!firstSlot) throw new Error("Expected the saved Website state.");
    expect(firstSlot.textContent).toContain("Rion portal");
    expect(firstSlot.textContent).toContain("studio.youtube.com");
    expect(firstSlot.getAttribute("data-workspace-web-url"))
      .toBe("https://studio.youtube.com/channel/test");
    expect(screen.queryByRole("textbox", { name: "Start URL" })).toBeNull();
  });

  it("shows every workspace layout in a single-select menu", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const router = createMemoryRouter(
      [
        {
          path: "/workspaces/:id/edit",
          element: (
            <WorkspaceEditorRoute
              games={[game()]}
              isSaving={false}
              roles={[role(1), role(2)]}
              statusByRole={new Map()}
              t={t}
              workspaces={[workspace()]}
              onSave={onSave}
            />
          )
        }
      ],
      { initialEntries: ["/workspaces/workspace-1/edit"] }
    );

    const { container } = render(
      <ConfirmationProvider>
        <RouterProvider router={router} />
      </ConfirmationProvider>
    );

    const layoutSelect = screen.getByRole("combobox", { name: "Layout" });
    const name = screen.getByRole("textbox", { name: "Workspace name" }) as HTMLInputElement;

    expect(screen.getByRole("heading", { level: 1, name: "Edit Workspace" })).toBeTruthy();
    expect(container.querySelector("[contenteditable]")).toBeNull();
    expect(name.value).toBe("Party");
    expect(name.name).toBe("name");
    expect(name.maxLength).toBe(80);
    expect(screen.getByText("Use a recognizable name for this saved layout.")).toBeTruthy();
    expect(layoutSelect.id).toBe("workspace-layout");
    expect(layoutSelect.className).toContain("w-full");
    expect(layoutSelect.closest(".glass-inset")?.className).not.toContain("col-span-full");
    expect(layoutSelect.textContent).toContain("Two columns");
    expect(layoutSelect.querySelector("svg")).not.toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();

    await user.click(layoutSelect);

    const layoutOptions = screen.getAllByRole("option");
    const selectedOption = screen.getByRole("option", { name: "Two columns" });
    const nineGridOption = screen.getByRole("option", { name: "Nine grid" });

    expect(layoutOptions).toHaveLength(workspaceLayoutTemplates.length);
    layoutOptions.forEach((option) => expect(option.querySelector("svg")).not.toBeNull());
    expect(selectedOption.getAttribute("data-state")).toBe("checked");
    expect(selectedOption.getAttribute("data-workspace-layout-option")).toBe("two_columns");
    expect(nineGridOption.getAttribute("data-state")).toBe("unchecked");

    await user.click(nineGridOption);
    fireEvent.change(name, { target: { value: "Renamed workspace" } });

    expect(layoutSelect.textContent).toContain("Nine grid");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(container.querySelectorAll("[data-workspace-slot-index]")).toHaveLength(9);

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0]).toMatchObject({
      name: "Renamed workspace",
      template: "nine_grid",
      slots: expect.arrayContaining([
        expect.objectContaining({ roleId: "role-1" }),
        expect.objectContaining({ roleId: "role-2" })
      ])
    });
    expect(onSave.mock.calls[0][0].slots).toHaveLength(9);
  });

  it("merges background runtime zoom changes into hidden form state", () => {
    const previous = workspace().slots.map((slot) => slot.roleId === "role-1"
      ? { ...slot, browserZoomPercent: 110 }
      : slot);
    const runtimeUpdated = previous.map((slot) => slot.roleId === "role-1"
      ? { ...slot, browserZoomPercent: 120 }
      : slot);

    expect(mergeWorkspaceRuntimeOverrides(previous, previous, runtimeUpdated)[0])
      .toMatchObject({ browserZoomPercent: 120 });

    const locallyResized = previous.map((slot, index) => index === 0
      ? { ...slot, rect: { ...slot.rect, width: 0.55 } }
      : slot);
    expect(mergeWorkspaceRuntimeOverrides(locallyResized, previous, runtimeUpdated)[0])
      .toMatchObject({ browserZoomPercent: 120, rect: { width: 0.55 } });

    const previousWeb = workspace().slots.map((slot, index) => index === 0
      ? { ...slot, roleId: undefined, web: { lastUrl: "https://old.example.test/path" } }
      : slot);
    const runtimeWeb = previousWeb.map((slot, index) => index === 0
      ? { ...slot, web: { lastUrl: "https://new.example.test/resumed" } }
      : slot);
    const locallyRenamedForm = previousWeb.map((slot, index) => index === 0
      ? { ...slot, rect: { ...slot.rect, width: 0.55 } }
      : slot);
    expect(mergeWorkspaceRuntimeOverrides(
      locallyRenamedForm,
      previousWeb,
      runtimeWeb
    )[0]).toMatchObject({
      rect: { width: 0.55 },
      web: { lastUrl: "https://new.example.test/resumed" }
    });

    // Status pushes resend unchanged snapshots; the editor keeps its slots
    // array so an in-progress divider drag is not aborted.
    expect(mergeWorkspaceRuntimeOverrides(locallyResized, previous, structuredClone(previous)))
      .toBe(locallyResized);
    expect(mergeWorkspaceRuntimeOverrides(locallyRenamedForm, previousWeb, structuredClone(previousWeb)))
      .toBe(locallyRenamedForm);
  });

  it("hides role zoom while preserving it through workspace saves", async () => {
    const roles = Array.from({ length: 7 }, (_value, index) => role(index + 1));
    const selectedWorkspace = workspace();
    selectedWorkspace.slots[0].browserZoomPercent = 96;
    const onSave = vi.fn().mockResolvedValue(undefined);
    const router = createMemoryRouter(
      [
        {
          path: "/workspaces/:id/edit",
          element: (
            <WorkspaceEditorRoute
              games={[game()]}
              isSaving={false}
              roles={roles}
              statusByRole={new Map()}
              t={t}
              workspaces={[selectedWorkspace]}
              onSave={onSave}
            />
          )
        }
      ],
      { initialEntries: ["/workspaces/workspace-1/edit"] }
    );

    const { container } = render(
      <ConfirmationProvider>
        <RouterProvider router={router} />
      </ConfirmationProvider>
    );

    const rolePanel = container.querySelector<HTMLElement>("[data-workspace-role-panel]");
    const layoutPreview = container.querySelector<HTMLElement>("[data-workspace-layout-preview]");
    const scrollRegion = container.querySelector<HTMLElement>("[data-workspace-role-scroll]");
    const roleList = container.querySelector<HTMLElement>("[data-workspace-role-list]");
    const roleButtons = container.querySelectorAll<HTMLElement>("[data-workspace-role-id]");
    const verticalResizeHandle = container.querySelector<HTMLElement>("button.cursor-col-resize");
    const workspaceHelps = container.querySelectorAll<HTMLElement>("[data-workspace-help]");

    expect(screen.queryByRole("combobox", { name: "Browser zoom" })).toBeNull();
    expect(screen.queryByText("Role zoom")).toBeNull();
    expect(screen.queryByText("Follow workspace")).toBeNull();
    expect(screen.queryByText("96%")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Resource mode" })).toBeNull();
    expect(screen.queryByText("Unrestricted")).toBeNull();
    expect(workspaceHelps).toHaveLength(3);
    expect(workspaceHelps[0].getAttribute("data-workspace-help")).toBe("editing");
    expect(workspaceHelps[1].getAttribute("data-workspace-help")).toBe("launch");
    expect(workspaceHelps[2].getAttribute("data-workspace-help")).toBe("runtime");
    expect(workspaceHelps[0].textContent).toContain("Editing content and layout");
    expect(workspaceHelps[0].textContent).toContain("A role can appear only once");
    expect(workspaceHelps[0].textContent).toContain("content outside the new layout is not kept");
    expect(workspaceHelps[1].textContent).toContain("Opening the workspace");
    expect(workspaceHelps[1].textContent).toContain("at least one role or Website before opening");
    expect(workspaceHelps[1].textContent).toContain("most recently focused game window");
    expect(workspaceHelps[2].textContent).toContain("While running");
    expect(workspaceHelps[2].textContent).toContain("Each viewport adapts independently");
    expect(workspaceHelps[2].textContent).toContain("Command +/−/0 on macOS");
    expect(workspaceHelps[2].textContent).toContain("Ctrl +/−/0 on Windows");
    expect(workspaceHelps[2].textContent).toContain("View menu zoom controls the whole game window");
    expect(workspaceHelps[2].textContent).toContain("current scale appears briefly");
    expect(workspaceHelps[2].textContent).toContain("native background throttling");
    expect(workspaceHelps[2].textContent).toContain("does not inject an additional CPU limiter");
    workspaceHelps.forEach((workspaceHelp) => {
      expect(workspaceHelp.querySelector("svg")).toBeNull();
      expect(workspaceHelp.querySelectorAll("section")).toHaveLength(1);
      expect(workspaceHelp.querySelectorAll("li").length).toBeGreaterThan(0);
      expect(workspaceHelp.className).toContain("rounded-md");
      expect(workspaceHelp.className).toContain("p-4");
      expect(workspaceHelp.className).not.toContain("bg-background/25");
    });
    expect(workspaceHelps[2].parentElement?.lastElementChild).toBe(workspaceHelps[2]);
    expect(screen.queryByRole("combobox", { name: "Initial primary" })).toBeNull();
    expect(screen.queryByText("Primary")).toBeNull();
    expect(rolePanel?.className).toContain("flex-col");
    expect(rolePanel?.className).toContain("workspace-editor-sidebar");
    expect(layoutPreview?.className).toContain("aspect-[8/5]");
    expect(layoutPreview?.className).toContain("min-h-[320px]");
    expect(layoutPreview?.className).not.toContain("aspect-[16/9]");
    expect(scrollRegion?.className).toContain("max-h-[clamp(320px,45vh,440px)]");
    expect(scrollRegion?.className).toContain("overflow-y-auto");
    expect(scrollRegion?.className).toContain("overflow-x-hidden");
    expect(scrollRegion?.className).toContain("workspace-editor-role-list");
    expect(roleList?.className).toContain("auto-rows-max");
    expect(roleList?.className).toContain("content-start");
    expect(verticalResizeHandle?.className).toContain("w-[var(--control-hit-size)]");
    expect(roleButtons).toHaveLength(7);
    roleButtons.forEach((button) => {
      expect(button.className).toContain("h-[52px]");
      expect(button.className).toContain("touch-none");
      expect(button.hasAttribute("draggable")).toBe(false);
    });

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].slots[0]).toMatchObject({ browserZoomPercent: 96 });

    fireEvent.click(roleButtons[2]);

    expect(roleButtons[2].textContent).toContain("S1");
  });

  it.each(["darwin", "win32"] as const)("assigns and swaps slots with pointer dragging on %s", async (platform) => {
    document.documentElement.dataset.platform = platform === "darwin" ? "mac" : "windows";
    const selectedWorkspace = workspace();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const router = createMemoryRouter(
      [
        {
          path: "/workspaces/:id/edit",
          element: (
            <WorkspaceEditorRoute
              games={[game()]}
              isSaving={false}
              roles={[role(1), role(2), role(3)]}
              statusByRole={new Map()}
              t={t}
              workspaces={[selectedWorkspace]}
              onSave={onSave}
            />
          )
        }
      ],
      { initialEntries: ["/workspaces/workspace-1/edit"] }
    );

    const { container } = render(
      <ConfirmationProvider>
        <RouterProvider router={router} />
      </ConfirmationProvider>
    );
    const roleButton = container.querySelector<HTMLElement>("[data-workspace-role-id='role-3']");
    const firstSlot = container.querySelector<HTMLElement>("[data-workspace-slot-index='0']");
    if (!roleButton || !firstSlot) throw new Error("Expected workspace drag sources and targets.");

    pointerDrag(roleButton, firstSlot, 11);
    expect(firstSlot.getAttribute("data-workspace-assigned-role-id")).toBe("role-3");

    const firstSlotHandle = firstSlot.querySelector<HTMLElement>("[data-workspace-slot-drag-handle]");
    const secondSlot = container.querySelector<HTMLElement>("[data-workspace-slot-index='1']");
    if (!firstSlotHandle || !secondSlot) throw new Error("Expected assigned slot drag handle.");
    pointerDrag(firstSlotHandle, secondSlot, 12);

    expect(firstSlot.getAttribute("data-workspace-assigned-role-id")).toBe("role-2");
    expect(secondSlot.getAttribute("data-workspace-assigned-role-id")).toBe("role-3");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].slots.map((slot: LaunchWorkspace["slots"][number]) => slot.roleId))
      .toEqual(["role-2", "role-3"]);
  });

  it("commits resize on pointer up and reverts pointer cancel, blur, Escape, and unmount", async () => {
    let nextFrameId = 1;
    const frames = new Map<number, FrameRequestCallback>();
    const requestFrame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      const frameId = nextFrameId++;
      frames.set(frameId, callback);
      return frameId;
    });
    const cancelFrame = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((frameId) => {
      frames.delete(frameId);
    });
    const addEventListener = vi.spyOn(window, "addEventListener");
    const onSave = vi.fn().mockResolvedValue(undefined);
    const router = createMemoryRouter(
      [
        {
          path: "/workspaces/:id/edit",
          element: (
            <WorkspaceEditorRoute
              games={[game()]}
              isSaving={false}
              roles={[role(1), role(2)]}
              statusByRole={new Map()}
              t={t}
              workspaces={[workspace()]}
              onSave={onSave}
            />
          )
        }
      ],
      { initialEntries: ["/workspaces/workspace-1/edit"] }
    );

    const { container, unmount } = render(
      <ConfirmationProvider>
        <RouterProvider router={router} />
      </ConfirmationProvider>
    );
    const preview = container.querySelector<HTMLElement>("[data-workspace-layout-preview]");
    const resizeHandle = screen.getByRole("button", { name: "Resize column divider 1" });
    if (!preview) throw new Error("Expected workspace preview.");
    setBounds(preview, 0, 0, 1000, 500);

    expect(resizeHandle.className).toContain("touch-none");
    fireEvent.pointerDown(resizeHandle, { button: 0, clientX: 500, clientY: 250, pointerId: 7 });
    fireEvent.pointerMove(window, { clientX: 600, clientY: 250, pointerId: 7 });
    fireEvent.pointerMove(window, { clientX: 700, clientY: 250, pointerId: 7 });

    expect(requestFrame).toHaveBeenCalledOnce();
    expect(addEventListener.mock.calls.some(([eventName, _listener, options]) =>
      eventName === "pointermove" &&
      typeof options === "object" &&
      options !== null &&
      options.passive === true
    )).toBe(true);
    const firstFrame = frames.get(1);
    frames.delete(1);
    act(() => firstFrame?.(0));

    const firstSlot = container.querySelector<HTMLElement>("[data-workspace-slot-index='0']");
    expect(firstSlot?.parentElement?.style.width).toBe("70%");

    fireEvent.pointerMove(window, { clientX: 800, clientY: 250, pointerId: 7 });
    expect(requestFrame).toHaveBeenCalledTimes(2);
    fireEvent.pointerUp(window, { clientX: 800, clientY: 250, pointerId: 7 });
    expect(cancelFrame).toHaveBeenCalledWith(2);
    expect(frames.size).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    const savedWidths = onSave.mock.calls[0][0].slots
      .map((slot: LaunchWorkspace["slots"][number]) => slot.rect.width);
    expect(savedWidths[0]).toBeCloseTo(0.8);
    expect(savedWidths[1]).toBeCloseTo(0.2);

    fireEvent.pointerDown(resizeHandle, { button: 0, clientX: 800, clientY: 250, pointerId: 8 });
    fireEvent.pointerMove(window, { clientX: 650, clientY: 250, pointerId: 8 });
    expect(frames.has(3)).toBe(true);
    fireEvent.pointerCancel(window, { clientX: 650, clientY: 250, pointerId: 8 });
    expect(cancelFrame).toHaveBeenCalledWith(3);
    expect(firstSlot?.parentElement?.style.width).toBe("80%");

    fireEvent.pointerDown(resizeHandle, { button: 0, clientX: 800, clientY: 250, pointerId: 9 });
    fireEvent.pointerMove(window, { clientX: 600, clientY: 250, pointerId: 9 });
    fireEvent.blur(window);
    expect(cancelFrame).toHaveBeenCalledWith(4);
    expect(firstSlot?.parentElement?.style.width).toBe("80%");

    fireEvent.pointerDown(resizeHandle, { button: 0, clientX: 800, clientY: 250, pointerId: 10 });
    fireEvent.pointerMove(window, { clientX: 550, clientY: 250, pointerId: 10 });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(cancelFrame).toHaveBeenCalledWith(5);
    expect(firstSlot?.parentElement?.style.width).toBe("80%");

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave.mock.calls[1][0].slots[0].rect.width).toBeCloseTo(0.8);

    fireEvent.pointerDown(resizeHandle, { button: 0, clientX: 800, clientY: 250, pointerId: 11 });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 250, pointerId: 11 });
    expect(frames.has(6)).toBe(true);
    unmount();
    expect(cancelFrame).toHaveBeenCalledWith(6);
    expect(frames.size).toBe(0);
  });

  it("moves a focused divider with the arrow keys and stops at the smallest slot size", async () => {
    const { container, onSave } = renderSavedWorkspace();
    const user = userEvent.setup();
    const resizeHandle = screen.getByRole("button", { name: "Resize column divider 1" });
    const firstSlotWidth = (): number => Number.parseFloat(
      container.querySelector<HTMLElement>("[data-workspace-slot-index='0']")?.parentElement?.style.width ?? ""
    );

    resizeHandle.focus();
    await user.keyboard("{ArrowRight}{ArrowRight}{ArrowLeft}{ArrowUp}");
    expect(firstSlotWidth()).toBeCloseTo(51);
    expect(document.activeElement).toBe(resizeHandle);

    await user.keyboard("{ArrowLeft>60/}");
    expect(firstSlotWidth()).toBeCloseTo(20);

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].slots.map((slot: LaunchWorkspace["slots"][number]) => slot.rect.width))
      .toEqual([expect.closeTo(0.2), expect.closeTo(0.8)]);
  });

  it("locks the dividers while the workspace is being saved", () => {
    const { container } = renderSavedWorkspace({ isSaving: true });
    const preview = container.querySelector<HTMLElement>("[data-workspace-layout-preview]");
    const resizeHandle = screen.getByRole<HTMLButtonElement>("button", { name: "Resize column divider 1" });
    if (!preview) throw new Error("Expected workspace preview.");
    setBounds(preview, 0, 0, 1000, 500);

    expect(resizeHandle.disabled).toBe(true);
    fireEvent.pointerDown(resizeHandle, { button: 0, clientX: 500, clientY: 250, pointerId: 7 });
    fireEvent.pointerMove(window, { clientX: 700, clientY: 250, pointerId: 7 });
    fireEvent.pointerUp(window, { clientX: 700, clientY: 250, pointerId: 7 });
    expect(container.querySelector<HTMLElement>("[data-workspace-slot-index='0']")?.parentElement?.style.width)
      .toBe("50%");
  });

  it("saves the slot of a role that was deleted meanwhile as the empty slot it shows", async () => {
    const { container, onSave } = renderSavedWorkspace({ roles: [role(1)] });
    expect(container.querySelector("[data-workspace-slot-index='1']")?.textContent).toBe("Slot 2Empty");

    await userEvent.setup().click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].slots).toEqual([
      workspace().slots[0],
      { id: "slot-2", rect: workspace().slots[1].rect }
    ]);
  });

  it("shows content-aware help and keeps an empty workspace saveable", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const router = createMemoryRouter(
      [
        {
          path: "/workspaces/new",
          element: (
            <WorkspaceEditorRoute
              games={[game()]}
              isSaving={false}
              roles={[]}
              statusByRole={new Map()}
              t={t}
              workspaces={[]}
              onSave={onSave}
            />
          )
        }
      ],
      { initialEntries: ["/workspaces/new"] }
    );

    const { container } = render(
      <ConfirmationProvider>
        <RouterProvider router={router} />
      </ConfirmationProvider>
    );

    const workspaceHelps = container.querySelectorAll("[data-workspace-help]");
    expect(workspaceHelps).toHaveLength(3);
    expect(workspaceHelps[0].textContent).toContain("Editing content and layout");
    expect(workspaceHelps[1].textContent).toContain("Opening the workspace");
    expect(workspaceHelps[1].textContent).toContain("at least one role or Website");
    expect(workspaceHelps[2].textContent).toContain("While running");
    expect(screen.queryByText("Role zoom")).toBeNull();
    expect(screen.queryByText("Follow workspace")).toBeNull();

    const saveButton = screen.getByRole("button", { name: "Create workspace" });
    expect(saveButton.hasAttribute("disabled")).toBe(false);
    await userEvent.setup().click(saveButton);
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0][0].slots.every(
      (slot: LaunchWorkspace["slots"][number]) => !slot.roleId && !slot.web
    )).toBe(true);
  });
});

const t: Translator = (key) => en[key];

function renderSavedWorkspace({ isSaving = false, roles = [role(1), role(2)] } = {}) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const router = createMemoryRouter([
    {
      path: "/workspaces/:id/edit",
      element: (
        <WorkspaceEditorRoute
          games={[game()]}
          isSaving={isSaving}
          roles={roles}
          statusByRole={new Map()}
          t={t}
          workspaces={[workspace()]}
          onSave={onSave}
        />
      )
    }
  ], { initialEntries: ["/workspaces/workspace-1/edit"] });
  const { container } = render(
    <ConfirmationProvider>
      <RouterProvider router={router} />
    </ConfirmationProvider>
  );
  return { container, onSave };
}

function game(): Game {
  return {
    id: "game-1",
    source: "custom",
    name: "Test game",
    defaultLaunchUrl: "https://example.test/play",
    createdAt: "2026-07-15T00:00:00.000Z",
    updatedAt: "2026-07-15T00:00:00.000Z"
  };
}

function role(index: number): Role {
  return {
    id: `role-${index}`,
    gameId: "game-1",
    name: `Role ${index}`,
    launchUrl: "https://example.test/play",
    notes: "",
    createdAt: "2026-07-15T00:00:00.000Z",
    updatedAt: "2026-07-15T00:00:00.000Z"
  };
}

function workspace(): LaunchWorkspace {
  return {
    id: "workspace-1",
    name: "Party",
    template: "two_columns",
    slots: [
      { id: "slot-1", roleId: "role-1", rect: { x: 0, y: 0, width: 0.5, height: 1 } },
      { id: "slot-2", roleId: "role-2", rect: { x: 0.5, y: 0, width: 0.5, height: 1 } }
    ],
    createdAt: "2026-07-15T00:00:00.000Z",
    updatedAt: "2026-07-15T00:00:00.000Z"
  };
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

function pointerDrag(source: HTMLElement, target: HTMLElement, pointerId: number): void {
  vi.mocked(document.elementFromPoint).mockReturnValue(target);
  fireEvent.pointerDown(source, {
    button: 0,
    clientX: 20,
    clientY: 120,
    isPrimary: true,
    pointerId
  });
  fireEvent.pointerMove(window, {
    clientX: 120,
    clientY: 120,
    isPrimary: true,
    pointerId
  });
  fireEvent.pointerUp(window, {
    clientX: 120,
    clientY: 120,
    isPrimary: true,
    pointerId
  });
}
