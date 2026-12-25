import { browser } from "@wdio/globals";
import type {} from "@wdio/electron-service";

import { runEncodedPowerShellJson } from "../../../scripts/encodedPowerShell.mjs";
import { runCompiledMacosSwift } from "./compiled-macos-swift";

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
    await runCompiledMacosSwift("macos-focused-window-key", [String(processId), key], 30_000);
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
