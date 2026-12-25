# Background Frame Rate

Settings → Interface → Background roles slows the drawing of game pages the
player is not working in. It is off by default. It changes only how often a page
draws; the connection, sound and game rules are untouched.

## Which page counts as operated

Chromium's own document focus is the single source of truth. The page gate reads
`document.hasFocus()` when the game asks for its next frame, so no copy of the
focus state is sent through Electron main and none can go stale. When another
game cell, a Global Web surface, the Rion Studio window or another application
has the keyboard, the page has no focus and draws at the chosen rate. The page's
`focus` event ends a waiting frame, so a returning player gets full speed at the
next screen refresh.

Pages that are hidden or fully covered already stop drawing in Chromium.

## Ownership and topology

- Rust owns `GameBrowserSettingsRecord.backgroundFrameRate` (`0`, `30`, `15` or
  `10` frames per second; `0` is off) and
  `RolePageSettingsRecord.fullFrameRate` for a role that always draws at full
  speed. Records written before the fields existed read as off.
- Electron main keeps a cached projection beside game-effect dimming
  (`chromiumRolePagePresentation.ts`): the settings follow Core `stateChanged`
  events, and running macros follow Core `macroStatuses` events. A role with an
  active macro gets limit `0`, because a slowed page could miss a short key
  press between two frames. Nothing polls and nothing retries; a page that is
  closing has nothing left to receive.
- The role preload asks for the limit synchronously at document start and gets
  later changes over the page presentation channel.
- `contextBridge.executeInMainWorld` installs
  `src/electron/preload/chromiumRoleFrameRateRuntime.ts` the first time a limit
  applies to a page. A page that never has a limit keeps the browser's own
  functions. The setter stays in the preload's isolated world.

## Frame gate

- Only `requestAnimationFrame` and `cancelAnimationFrame` of the page's main
  frame are wrapped. A focused or unlimited page goes straight to the native
  functions.
- Waiting callbacks run together inside one native frame, in request order, with
  that frame's timestamp. The wait ends 4 ms early so the frame lands on the due
  screen refresh, and the due time keeps its phase so 144 Hz displays hold the
  chosen average.
- The gate is installed before the game-effect hooks. Their per-frame copy counts
  use the same function, so one counted frame stays one drawn frame.
- A game that saved the browser's function before the first limit was chosen
  follows it after the page reloads.
