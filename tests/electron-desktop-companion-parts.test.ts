import { describe, expect, it, vi } from "vitest";

import {
  formatWindowToggleShortcut,
  isAssignableWindowToggleShortcut,
  windowToggleShortcutFromKeyEvent
} from "../src/shared/desktopCompanion";
import { DesktopNotifications, type NativeNotification } from
  "../src/electron/main/desktopNotifications";
import { readLoginItem, writeLoginItem } from "../src/electron/main/loginItem";
import { resourceUsageSnapshot } from "../src/electron/main/roleResourceUsage";
import { createWindowVisibilityToggle, WindowToggleShortcut } from
  "../src/electron/main/windowToggleShortcut";

function chord(code: string, ...modifiers: ("alt" | "ctrl" | "meta" | "shift")[]) {
  return {
    code,
    altKey: modifiers.includes("alt"),
    ctrlKey: modifiers.includes("ctrl"),
    metaKey: modifiers.includes("meta"),
    shiftKey: modifiers.includes("shift")
  };
}

describe("window toggle accelerators", () => {
  it("records a complete chord for each platform", () => {
    expect(windowToggleShortcutFromKeyEvent(chord("KeyH", "meta", "alt"), "darwin")).toBe("Command+Alt+H");
    expect(windowToggleShortcutFromKeyEvent(chord("KeyH", "ctrl", "alt"), "win32")).toBe("Control+Alt+H");
    expect(windowToggleShortcutFromKeyEvent(chord("ArrowUp", "meta", "shift"), "win32")).toBe("Super+Shift+Up");
    expect(windowToggleShortcutFromKeyEvent(chord("F9", "ctrl"), "win32")).toBe("Control+F9");
  });

  it("never takes a common chord away from other apps", () => {
    for (const event of [
      chord("KeyC", "meta"), chord("KeyQ", "meta"), chord("KeyA"), chord("KeyA", "shift"),
      chord("F5"), chord("F5", "shift"), chord("AltLeft", "ctrl", "alt"), chord("Semicolon", "ctrl", "alt")
    ]) expect(windowToggleShortcutFromKeyEvent(event, "darwin")).toBeNull();
    for (const accelerator of ["", "Command", "Command+C", "Alt+Alt+H", "Foo+Alt+H", "Command+Alt+h"]) {
      expect(isAssignableWindowToggleShortcut(accelerator)).toBe(false);
    }
  });

  it("shows the chord the way each system writes it", () => {
    expect(formatWindowToggleShortcut("Command+Alt+Up", "darwin")).toBe("⌘⌥↑");
    expect(formatWindowToggleShortcut("Control+Super+H", "win32")).toBe("Ctrl+Win+H");
  });
});

describe("window toggle shortcut", () => {
  function shortcut(accept: (accelerator: string) => boolean) {
    const registry = { register: vi.fn(accept), unregister: vi.fn() };
    return { registry, shortcut: new WindowToggleShortcut({ registry, toggle: vi.fn() }) };
  }

  it("keeps the working chord when the system refuses the next one", () => {
    const { registry, shortcut: owner } = shortcut((accelerator) => accelerator !== "Control+Alt+J");
    owner.replace("Control+Alt+H");
    expect(() => owner.replace("Control+Alt+J")).toThrowError(
      expect.objectContaining({ code: "WINDOW_TOGGLE_SHORTCUT_UNAVAILABLE" })
    );
    expect(owner.registered).toBe("Control+Alt+H");
    expect(registry.unregister).not.toHaveBeenCalled();
    owner.replace(undefined);
    expect(owner.registered).toBeNull();
    expect(registry.unregister).toHaveBeenCalledExactlyOnceWith("Control+Alt+H");
  });

  it("hides and shows the whole application on macOS", () => {
    let hidden = false;
    const application = {
      focus: vi.fn(),
      hide: vi.fn(() => { hidden = true; }),
      isHidden: () => hidden,
      show: vi.fn(() => { hidden = false; })
    };
    const topLevelWindows = vi.fn(() => []);
    const toggle = createWindowVisibilityToggle({
      application, platform: "darwin", presentMainWindow: vi.fn(), topLevelWindows
    });
    toggle();
    expect(application.hide).toHaveBeenCalledOnce();
    expect(application.focus).not.toHaveBeenCalled();
    toggle();
    expect(application.show).toHaveBeenCalledOnce();
    expect(application.focus).toHaveBeenCalledExactlyOnceWith({ steal: true });
    expect(topLevelWindows).not.toHaveBeenCalled();
  });

  it("minimizes on Windows and restores only what it minimized", () => {
    const window = (id: number, state: "closed" | "minimized" | "shown") => ({
      id,
      isDestroyed: () => false,
      isMinimized: () => state === "minimized",
      isVisible: () => state === "shown",
      minimize: vi.fn(() => { state = "minimized"; }),
      restore: vi.fn(() => { state = "shown"; })
    });
    const windows = [window(1, "shown"), window(2, "minimized"), window(3, "closed"), window(4, "shown")];
    const presentMainWindow = vi.fn();
    const toggle = createWindowVisibilityToggle({
      application: { focus: vi.fn() },
      platform: "win32",
      presentMainWindow,
      topLevelWindows: () => windows
    });
    toggle();
    expect(windows.map((candidate) => candidate.minimize.mock.calls.length)).toEqual([1, 0, 0, 1]);
    toggle();
    expect(windows.map((candidate) => candidate.restore.mock.calls.length)).toEqual([1, 0, 0, 1]);
    expect(presentMainWindow).not.toHaveBeenCalled();
  });

  it("opens the main window when nothing on Windows can be restored", () => {
    const presentMainWindow = vi.fn();
    createWindowVisibilityToggle({
      application: { focus: vi.fn() }, platform: "win32", presentMainWindow, topLevelWindows: () => []
    })();
    expect(presentMainWindow).toHaveBeenCalledOnce();
  });
});

describe("login item", () => {
  function application(settings: Record<string, unknown>, isPackaged = true) {
    const current = { openAtLogin: false, ...settings };
    return {
      isPackaged,
      getLoginItemSettings: () => current,
      setLoginItemSettings: vi.fn((next: { openAtLogin: boolean }) => { Object.assign(current, next); })
    };
  }

  it("reads the state the operating system reports", () => {
    expect(readLoginItem(application({}, false), "darwin")).toBe("unavailable");
    expect(readLoginItem(application({ status: "requires-approval" }), "darwin")).toBe("requires-approval");
    expect(readLoginItem(application({ openAtLogin: true, status: "enabled" }), "darwin")).toBe("on");
    expect(readLoginItem(application({ openAtLogin: true, executableWillLaunchAtLogin: false }), "win32"))
      .toBe("requires-approval");
    expect(readLoginItem(application({}), "win32")).toBe("off");
  });

  it("reports a change the operating system ignored", () => {
    const accepted = application({});
    expect(writeLoginItem(accepted, "win32", true)).toBe("on");
    const ignored = application({});
    ignored.setLoginItemSettings.mockImplementation(() => undefined);
    expect(() => writeLoginItem(ignored, "darwin", true)).toThrowError(
      expect.objectContaining({ code: "LOGIN_ITEM_UPDATE_FAILED" })
    );
    const development = application({}, false);
    expect(() => writeLoginItem(development, "darwin", true)).toThrow();
    expect(development.setLoginItemSettings).not.toHaveBeenCalled();
  });
});

describe("desktop notifications", () => {
  function notifications(supported = true) {
    const created: { options: { title: string; body: string }; emit: (event: string, ...args: unknown[]) => void }[] = [];
    const onError = vi.fn();
    const owner = new DesktopNotifications({
      isSupported: () => supported,
      onError,
      create: (options) => {
        const listeners = new Map<string, (...args: unknown[]) => void>();
        created.push({ options, emit: (event, ...args) => listeners.get(event)?.(...args) });
        return {
          on: (event: string, listener: (...args: unknown[]) => void) => listeners.set(event, listener),
          show: vi.fn()
        } as unknown as NativeNotification;
      }
    });
    return { created, onError, owner };
  }

  it("writes every message in the app language and runs its click", () => {
    const { created, owner } = notifications();
    const onClick = vi.fn();
    owner.show("zh-TW", { kind: "macroFailed", macroName: "補血" }, onClick);
    owner.show("zh-CN", { kind: "macroFailed", macroName: "补血" }, onClick);
    owner.show("en", { kind: "timerElapsed", roleName: "Mage", minutes: 5 }, onClick);
    owner.show("ja", { kind: "breakReminder", minutes: 90 }, onClick);
    expect(created.map(({ options }) => options.title)).toEqual([
      "巨集「補血」已停止", "宏「补血」已停止", "Time's up", "少し休憩しましょう"
    ]);
    expect(created[2]!.options.body).toBe("Mage's 5-minute timer finished.");
    created[0]!.emit("click");
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("reports a rejected or unsupported notification", () => {
    const rejected = notifications();
    rejected.owner.show("en", { kind: "test" }, vi.fn());
    rejected.created[0]!.emit("failed", {}, "denied");
    expect(rejected.onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: "denied" }), { kind: "test" }
    );
    const unsupported = notifications(false);
    unsupported.owner.show("en", { kind: "test" }, vi.fn());
    expect(unsupported.created).toEqual([]);
    expect(unsupported.onError).toHaveBeenCalledOnce();
  });
});

describe("resource usage", () => {
  it("adds up each role's own processes and keeps graphics separate", () => {
    const metric = (pid: number, type: string, cpu: number, workingSetSize: number, privateBytes?: number) => ({
      pid, type, cpu: { percentCPUUsage: cpu }, memory: { workingSetSize, ...(privateBytes ? { privateBytes } : {}) }
    });
    expect(resourceUsageSnapshot(
      [metric(1, "Browser", 1, 100), metric(2, "GPU", 4, 200), metric(3, "Tab", 10, 300, 250), metric(4, "Tab", 5, 50)],
      [
        { roleId: "a", processIds: new Set([3, 4]) },
        { roleId: "b", processIds: new Set([99]) }
      ]
    )).toEqual({
      roles: [
        { roleId: "a", cpuPercent: 15, memoryBytes: 300 * 1024 },
        { roleId: "b", cpuPercent: 0, memoryBytes: 0 }
      ],
      graphics: { cpuPercent: 4, memoryBytes: 200 * 1024 },
      total: { cpuPercent: 20, memoryBytes: 600 * 1024 }
    });
  });
});
