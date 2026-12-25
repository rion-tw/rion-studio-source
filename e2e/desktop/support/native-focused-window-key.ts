import { browser } from "@wdio/globals";
import type {} from "@wdio/electron-service";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { runEncodedPowerShellJson } from "../../../scripts/encodedPowerShell.mjs";

const MACOS_KEYS = {
  closeWindow: { code: 13, flags: ".maskCommand" },
  escape: { code: 53, flags: "[]" }
} as const;
const WINDOWS_KEYS = { closeWindow: "^w", escape: "{ESC}" } as const;

/**
 * Presses one key through the operating system in the window with this title.
 * Keys sent through DevTools skip Electron's `before-input-event`, so they can't
 * show that a window handles its own shortcuts.
 */
export async function pressKeyInFocusedWindow(input: Readonly<{
  key: "closeWindow" | "escape";
  platform: "macos" | "windows";
  processId: number;
  title: string;
}>): Promise<void> {
  const { key, platform, processId, title } = input;
  await browser.waitUntil(() => browser.electron.execute((electron, expected) =>
    electron.BrowserWindow.getFocusedWindow()?.getTitle() === expected, title), {
    timeout: 10_000, timeoutMsg: `The window "${title}" has no keyboard focus`
  });
  if (platform === "macos") {
    const { code, flags } = MACOS_KEYS[key];
    await promisify(execFile)("/usr/bin/xcrun", ["swift", "-e", `
import AppKit
guard NSWorkspace.shared.frontmostApplication?.processIdentifier == ${processId},
  let source = CGEventSource(stateID: .hidSystemState) else { fatalError("The app is not in front") }
for down in [true, false] {
  let event = CGEvent(keyboardEventSource: source, virtualKey: ${code}, keyDown: down)!
  event.flags = ${flags}
  event.post(tap: .cghidEventTap)
  usleep(20_000)
}
`], { timeout: 30_000 });
    return;
  }
  await runEncodedPowerShellJson(String.raw`
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class RionFocusedWindowKey {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
}
'@
[uint32]$owner = 0
[void][RionFocusedWindowKey]::GetWindowThreadProcessId([RionFocusedWindowKey]::GetForegroundWindow(), [ref]$owner)
if ($owner -ne $payload.processId) { throw 'The app is not in front' }
[System.Windows.Forms.SendKeys]::SendWait($payload.keys)
@{ completed = $true } | ConvertTo-Json -Compress
`, { keys: WINDOWS_KEYS[key], processId }, { timeoutMilliseconds: 30_000 });
}
