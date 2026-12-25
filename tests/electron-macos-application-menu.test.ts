import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";

import { setGameWindowMenuItemsEnabled } from "../src/electron/main/electronApplicationMenuCommands";
import { installWindowsApplicationMenu } from "../src/electron/main/windowsApplicationMenu";
import { installMacosApplicationMenu } from
  "../src/electron/main/macosApplicationMenu";

describe("macOS native application menu", () => {
  it("routes retained AppKit fullscreen and other Core shortcuts through the controller", () => {
    const nativeMenu = { identity: "macos-native-menu" };
    let capturedTemplate: MenuItemConstructorOptions[] = [];
    const buildFromTemplate = vi.fn((template: MenuItemConstructorOptions[]) => {
      capturedTemplate = template;
      return nativeMenu;
    });
    const setApplicationMenu = vi.fn();
    const executeShortcut = vi.fn();
    const executeQuickAccess = vi.fn();
    const activateTabAt = vi.fn();
    const captureScreenshot = vi.fn();

    installMacosApplicationMenu(
      {
        buildFromTemplate: buildFromTemplate as never,
        setApplicationMenu: setApplicationMenu as never
      },
      "Rion Studio",
      executeShortcut,
      executeQuickAccess,
      activateTabAt,
      captureScreenshot
    );

    const appItems = Array.isArray(capturedTemplate[0]?.submenu)
      ? capturedTemplate[0].submenu
      : [];
    const fileItems = Array.isArray(capturedTemplate[1]?.submenu)
      ? capturedTemplate[1].submenu
      : [];
    const viewMenu = capturedTemplate[3];
    const viewItems = Array.isArray(viewMenu?.submenu) ? viewMenu.submenu : [];
    const quit = appItems[8];
    const create = fileItems[0];
    const quickAccess = viewItems[0];
    const zoomIn = viewItems[3];
    const fullscreen = viewItems[6];

    expect(capturedTemplate[0]?.label).toBe("Rion Studio");
    expect(create).toMatchObject({
      accelerator: "Command+N",
      label: "New Game Window"
    });
    expect(quit).toMatchObject({
      accelerator: "Command+Q",
      label: "Quit Rion Studio"
    });
    expect(viewMenu).toMatchObject({
      id: "rion-runtime-window-view-menu",
      label: "View"
    });
    expect(viewItems.map((item) => "accelerator" in item
      ? item.accelerator
      : null)).toEqual([
      "Command+K",
      null,
      "Command+0",
      "Command+Plus",
      "Command+-",
      null,
      "Control+Command+F",
      "Command+=",
      null,
      null,
      "Command+Shift+S"
    ]);
    const screenshot = viewItems.at(-1) as MenuItemConstructorOptions;
    screenshot.click!({} as never, { id: 91 } as never, {} as never);
    expect(captureScreenshot).toHaveBeenCalledWith({ id: 91 });
    const tabItems = viewItems.at(-2)?.submenu as MenuItemConstructorOptions[];
    expect(tabItems.map((item) => item.accelerator)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((position) => `Command+${position}`)
    );
    tabItems[2]!.click!({} as never, { id: 91 } as never, {} as never);
    expect(activateTabAt).toHaveBeenCalledWith(3, { id: 91 });
    expect(fullscreen).toMatchObject({
      accelerator: "Control+Command+F",
      label: "Toggle Full Screen"
    });
    if (
      typeof create !== "object" || create === null ||
      typeof create.click !== "function" ||
      typeof quit !== "object" || quit === null ||
      typeof quit.click !== "function" ||
      typeof quickAccess !== "object" || quickAccess === null ||
      typeof quickAccess.click !== "function" ||
      typeof zoomIn !== "object" || zoomIn === null ||
      typeof zoomIn.click !== "function" ||
      typeof fullscreen !== "object" || fullscreen === null ||
      typeof fullscreen.click !== "function"
    ) throw new Error("Expected native shortcut callbacks");
    const focusedWindow = { id: 91 };
    quickAccess.click({} as never, focusedWindow as never, {} as never);
    create.click({} as never, focusedWindow as never, {} as never);
    zoomIn.click({} as never, focusedWindow as never, {} as never);
    fullscreen.click({} as never, focusedWindow as never, {} as never);
    quit.click({} as never, undefined as never, {} as never);
    expect(executeShortcut.mock.calls).toEqual([
      ["newGameWindow", focusedWindow],
      ["zoomIn", focusedWindow],
      ["toggleFullscreen", focusedWindow],
      ["quitApplication", undefined]
    ]);
    expect(executeQuickAccess).toHaveBeenCalledWith(focusedWindow);
    const unshiftedZoomIn = viewItems[7] as MenuItemConstructorOptions;
    expect(unshiftedZoomIn.visible).toBe(false);
    executeShortcut.mockClear();
    unshiftedZoomIn.click!({} as never, focusedWindow as never, {} as never);
    expect(executeShortcut.mock.calls).toEqual([["zoomIn", focusedWindow]]);
    expect(setApplicationMenu).toHaveBeenCalledWith(nativeMenu);
  });
});

describe("menu items that only a game window has", () => {
  it.each(["darwin", "win32"] as const)("turns them off and on again on %s", (platform) => {
    let template: MenuItemConstructorOptions[] = [];
    const port = {
      buildFromTemplate: (built: MenuItemConstructorOptions[]) => { template = built; return {} as never; },
      setApplicationMenu: vi.fn()
    };
    const ignore = vi.fn();
    if (platform === "darwin") installMacosApplicationMenu(port, "Rion Studio", ignore, ignore, ignore, ignore);
    else installWindowsApplicationMenu(port, ignore, ignore, ignore, ignore);
    const items = template.flatMap(({ submenu }) => Array.isArray(submenu) ? submenu : [])
      .map((item) => ({ ...item, enabled: true }));
    const menu = { getMenuItemById: (id: string) => (items.find((item) => item.id === id) ?? null) as never };
    const off = () => items.filter((item) => !item.enabled).map((item) => item.label);
    setGameWindowMenuItemsEnabled(menu, false);
    expect(off()).toEqual(platform === "darwin"
      ? ["Quick Open", "Toggle Full Screen"] : ["Toggle &Full Screen"]);
    setGameWindowMenuItemsEnabled(menu, true);
    expect(off()).toEqual([]);
    setGameWindowMenuItemsEnabled(null, false);
  });
});
