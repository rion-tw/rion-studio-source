import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { runEncodedPowerShellJson } from '../../../scripts/encodedPowerShell.mjs';

const WINDOWS_MENU_SCRIPT = String.raw`
[Console]::Error.WriteLine('extension-menu-stage: load-accessibility')
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$processCondition = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$payload.processId)
$condition = New-Object System.Windows.Automation.AndCondition(
  (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::MenuItem)),
  (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, [string]$payload.label))
)
function FindOwnedMenuItems {
  # Never traverse unrelated desktop providers: native popup menus can be
  # separate top-level windows, but must belong to the exact Electron process.
  $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
    [System.Windows.Automation.TreeScope]::Children, $processCondition)
  foreach ($window in $windows) {
    if ($window.Current.IsOffscreen) { continue }
    foreach ($item in $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)) {
      if (-not $item.Current.IsOffscreen -and $item.Current.IsEnabled) { $item }
    }
  }
}
[Console]::Error.WriteLine('extension-menu-stage: find-owned-menu')
$items = @(FindOwnedMenuItems)
if ($items.Count -ne 1 -or $items[0].Current.IsOffscreen -or -not $items[0].Current.IsEnabled) { throw 'Exact visible extension menu item missing' }
[Console]::Error.WriteLine('extension-menu-stage: act-on-visible-menu')
if ($payload.cancel) {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class RionMenuForeground {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
}
'@
  [uint32]$owner = 0
  [void][RionMenuForeground]::GetWindowThreadProcessId([RionMenuForeground]::GetForegroundWindow(), [ref]$owner)
  if ($owner -ne $payload.processId) { throw 'Extension menu lost foreground ownership' }
  [System.Windows.Forms.SendKeys]::SendWait('{ESC}')
  for ($attempt = 0; $attempt -lt 100; $attempt++) {
    $remaining = @(FindOwnedMenuItems)
    if ($remaining.Count -eq 0) { break }
    Start-Sleep -Milliseconds 50
  }
  if ($remaining.Count -ne 0) { throw 'Extension menu did not dismiss' }
} else {
  $invoke = $items[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
  $invoke.Invoke()
}
@{ completed = $true } | ConvertTo-Json -Compress
`;

/** Presses one visible native menu item, or dismisses its menu with Escape. */
export async function actOnVisibleNativeMenu(input: Readonly<{
  cancel?: boolean;
  label: string;
  platform: 'macos' | 'windows';
  processId: number;
  /** Another title in the same menu, so an equal label elsewhere never matches. */
  siblingLabel?: string;
}>): Promise<void> {
  const { cancel = false, label, platform, processId, siblingLabel = label } = input;
  if (platform === 'macos') {
    await promisify(execFile)('/usr/bin/xcrun', ['swift', resolve(import.meta.dirname, 'macos-appkit-menu.swift'), JSON.stringify({
      processId, cancel, actionLabels: [label], hideLabels: [siblingLabel], moveToNewWindowLabels: [siblingLabel]
    })], { timeout: 15_000 });
    return;
  }
  try {
    await runEncodedPowerShellJson(WINDOWS_MENU_SCRIPT, { processId, label, cancel }, {
      // DeadlineBound external UI Automation call; only exact visible menu
      // state and the extension's click receipt can establish success.
      timeoutMilliseconds: 30_000
    });
  } catch (error) {
    const failure = error as { code?: unknown; signal?: unknown; killed?: unknown; stderr?: unknown };
    throw new Error(`Windows extension menu ${cancel ? 'dismiss' : 'select'} failed: ` +
      JSON.stringify({ code: failure.code, signal: failure.signal, killed: failure.killed,
        stderr: String(failure.stderr ?? '').slice(-4096) }), { cause: error });
  }
}
