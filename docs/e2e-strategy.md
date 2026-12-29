# Desktop E2E and AI Development Strategy

`docs/e2e-coverage.json` is the versioned source of truth for desktop user-journey
coverage. Coverage is measured by product journeys, not bridge methods or source
lines. The targets declared in the manifest are authoritative and must not be
lowered without owner approval. Every product feature listed in the manifest
must have an automated UI happy path.

The manifest binds every active profile to one of the two Electron targets:
`chromium-v23-macos-appkit` retains AppKit windows, tabs and trusted input;
`chromium-v23-windows` uses the Windows Electron/Chromium host. Profiles inherit
phases only within one target. A Windows result cannot establish macOS evidence.

The owner authorized Tauri/System WebView retirement on 2026-09-09. Manifest
version 4 retains the immutable prior 41 P0/P1 journeys under
`retiredCompatibility`, including their digest and source SHA. Both active
targets must explicitly replace every source outcome with equal priority,
feature, kind and risk coverage. Retired journeys remain comparison evidence,
not a runnable second shell or an additional passing journey count.

## Profiles and gates

| Profile | Gate | Scope |
| --- | --- | --- |
| `smoke` | Alias for the complete native Chromium profile | Resolves to the macOS AppKit or Windows profile below; no reduced subset. |
| `full` | Alias for the same complete native Chromium profile | Hosted CI and cleanup verification retain every declared phase and journey. |
| `extended` | Optional hardware-runner profile alias | The complete native Chromium profile plus its secondary-display journey; not a cleanup prerequisite. |
| `chromium-macos-appkit-smoke` | Pull requests on hosted macOS | Chromium main-shell/preload/Core readiness, Electron native non-client drag regions, real Command+N/fullscreen/zoom application shortcuts through the retained NSMenu, visible Game/entity persistence, retained AppKit fullscreen-toolbar auto-hide/reveal/pin/restart parity, live Workspace gap projection plus real two-axis NSSplitter CGEvent dragging, real CoreGraphics tab reorder plus retained NSMenu move/detach/hide/reveal/reload and restart persistence, cross-entity CRUD/reorder/cleanup parity, managed-page Quick Access interception, visible Settings persistence, visible Macro authoring/list/scheduler plus foreground and hidden native-effect parity through the retained AppKit trusted-input adapter, exact-Session permission/download policy parity and OS-native file-upload parity from visible remote controls, system Settings boundaries including exact-PID native diagnostics-export cancellation, and a retained-v22 Role whose blocked launch, visible explicit reset, AppKit-hosted Chromium launch, and restart continuity are verified. |
| `chromium-windows-smoke` | Pull requests on hosted Windows | Chromium shell/preload/Core readiness bound to the Windows Electron target, real Ctrl+N/zoom shortcuts and visible toolbar fullscreen, visible Game/entity persistence, local-shell fullscreen-toolbar auto-hide/reveal/pin/restart parity, live Workspace gap projection plus two-axis WebDriver splitter dragging, visible context-menu controlled Role reload, paired cross-entity CRUD/reorder/cleanup parity, managed-page Quick Access and function-key Macro passthrough, visible Settings persistence, visible Macro authoring/list/scheduler parity, exact foreground and hidden native trusted-input effects plus the exact direct-View physical input gate, exact-Session permission/download policy parity and exact-PID native file-upload parity from visible remote controls, system Settings boundaries including exact-PID native diagnostics-export cancellation, and the retained-v22 Role explicit-reset and restart journey. |

Hosted CI runs each platform profile as two shards on separate runners
(`runDesktopE2e.mjs --shard=1/2` and `2/2`), beside a separate distribution
job that builds and verifies the release packages. `desktopE2eShards.mjs`
keeps every focused-run prerequisite chain, Windows physical-input
prerequisite, and shared user-data namespace on one shard in profile order, so
each phase sees exactly the state it would in an unsharded run. A shard skips
the profile-wide journey check; the `desktop-e2e-journeys` job instead requires
one passing report per shard from the same commit, every profile phase run
exactly once, and every journey PASS across their union. Local runs without
`--shard` keep the original single-runner gate.

The paired `chromium-chrome-profile-import-seed` / `restart` phases exercise
visible consent, cancellation, the native Chrome-folder picker, game/profile
selection and final confirmation. A separate bundled-Chromium fixture process
creates isolated origin-keyed LocalStorage; test-owned Chrome-schema SQLite
rows contain one matching cookie and one excluded domain. The source includes
an excluded LocalStorage origin too. Product Rust discovery/filtering and both
clean import/verification helpers remain in the actual path. UI counts must be
exactly one cookie and one LocalStorage entry, no pending import journal may
remain, and visible Role launch before/after restart must observe the same
markers under the required native host. Source bytes must remain unchanged.
These are fixture-data consent-flow tests; they do not claim real Chrome
DPAPI/Keychain, app-bound decryption, hardware, or production updater evidence.

The paired Chromium tab-topology phases use only visible native primary actions.
macOS reads the exact retained AppKit tab anchors, sends a real CoreGraphics drag
or right-click, and presses the real NSMenu item through Accessibility. It never
traverses the managed Chromium page's Accessibility tree to rediscover a known
tab. Windows sends real WebDriver pointer/context-menu input to the bundled host.
Read-only evidence binds Core and native order, generation, topology revision,
parent handle, and the selected-detach successor before and after restart.
Native geometry reads require one coherent Core/native snapshot pair before a
visible action. A focus or placement event may commit a newer Core revision
before its native projection finishes; reading that intermediate pair cannot
authorize a click. Preserve exact revision, generation, native owner and tab
cohort checks after admitted projection work, and propagate failed receipts.
Windows also resizes two exact hosts and proves content bounds equal the Chromium
viewport, then minimizes and visibly restores without a resize event. Debug
bridges only read these receipts and never perform a tab mutation.
The seed phase reports its failed-launch/loading/first-paint/window-reuse matrix
separately from the ordered tab lifecycle. Both cases are mandatory in the same
process and retain the existing per-action and per-case failure bounds. Only a
successfully verified launch cohort can enter the lifecycle case; splitting the
cases does not skip an outcome or infer completion from elapsed time.

Every macOS Swift helper (pointer, focus, shortcut, menu, file-panel, geometry,
window-control and pixel evidence) is a checked-in source under
`e2e/desktop/support`, and the runner compiles all of them once per run, before
the first phase. Journeys do not interpret Swift per call: a cold first
interpretation exceeded the 15-second geometry bound on CI, and each later call
paid for the interpreter again. Only the file-upload fallback for an incomplete
AppKit accessibility tree is still interpreted, because it almost never runs.
The compiled files belong to one run directory
and are never reused. Compilation has its own 120-second bound for each helper,
and a compiler failure stops the run before any phase. A phase that runs without
the prepared directory compiles the same source once under the same bound.
Each executable call keeps its own shorter native bound and its exact-owner and
receipt checks. A failure records its stage, elapsed time, exit
code, signal and stderr. Native input is never retried, and an unknown input
outcome is never replayed.

The desktop E2E build runs the steps of `build:electron` (type check, Rust addon,
bundles with their verification) at the same time, because none reads another's
output. `runDesktopE2e.mjs` downloads Electron and compiles the Swift helpers
beside that build. The first phase starts only after every step has succeeded.
Each phase resolves its Chromium version from the installed Electron service map
or the Electron binary; it does not download the online Electron release index.

`electron-core-flow-observations.json` is a complete JSON array after every
observation. The E2E main process appends to the file instead of rewriting it,
so a long phase keeps a constant cost for each Core command.

The paired `chromium-workspace-gap-dividers-seed` / `restart` phases create a
`main_left_stack_right` Workspace with two Roles and one Website, open it with a
1px gap, and then select 16px through the visible Settings UI while the native
host remains live. Read-only evidence proves the exact horizontal and vertical
surface gaps, stable window generation and topology revision for the appearance
change, and a higher native projection revision. The primary divider actions are
real CGEvents against AppKit splitters or WebDriver pointer streams against the
Windows bundled-host separators, selected by both axis and Core divider index.
Both terminal moves must update and persist only the Core-owned slot rects, and
restart must restore their layout with the 16px setting and no shell errors.

Resize coverage is deliberately not a full Cartesian matrix (owner-approved on
2026-10-21; the phase had grown to about 15 minutes and 536 screenshots). Every
1px/16px and material/black pair is still projected, pixel-checked, and dragged
on both divider axes. Native window resize runs all five borders once at
16px/black, with the minimum-to-large range and rapid reversals, and the other
pairs keep held and released evidence for the two-axis corner grip. The gated
first host projects and checks every pair in each barrier but runs the five-edge
sweep for one pair per barrier (16px/black with range and rapid reversals before
mount, 1px/material after it), and its maximize/fullscreen transitions run once
per barrier on alternating backgrounds.

First-host resize evidence requires acknowledgement of the submitted native frame
before comparing Chromium layout or capturing pixels. Each macOS corner-range
step clamps the requested frame to the actual `NSWindow.minSize`, read through
the existing desktop-E2E AppKit controller inspection under window id, generation,
native identity, and revision fences. Live BaseWindow object and handle fences
retain that same host. Electron's cached content-constraint conversion can differ
from this native corner-grip limit. Windows retains its exact HWND
`WM_GETMINMAXINFO` tracking constraints.
Both paced minimum-to-large steps and rapid reversals submit one physical input
stream and retain the actual pointer observation with the final frame receipt.
An intermediate AX frame can precede processing of the final drag event even
when the pointer has reached its destination, so first-host steps, including
standard-border returns, are acknowledged at their exact requested frame. A new
host's placement can exceed the frame AppKit permits for live border resize near
the screen edge (CI: a 960-point width returned to 935). Only the first right
and bottom return on macOS therefore has no held frame claim: after release the
test waits for the end-live-resize placement's next Core topology revision,
which follows every queued drag, before its released evidence. Every later
return targets that AppKit-produced frame and keeps exact held evidence.
A refused AX frame read is observation only: the helper records its AX error and
keeps observing within the same 10-second bound without resubmitting input.
This `internal-only` harness
reliability correction preserves both WORKSPACE-GAP-DIVIDERS-035 journeys, their
complete resize matrices, and the coverage targets. Focused helper tests verify
minimum clamping and receipt ownership; actual AppKit geometry and pixel
acceptance still require the macOS seed/restart CI phases after helper changes.

On macOS 27.0.1, AppKit applies every third drag of a bottom or left border resize
only when the next drag to a different position arrives; waiting, repeating the
position, and mouse up do not apply it. Each macOS move therefore arrives a quarter
point before its target and, once AppKit has taken those drags, submits the target
itself, so deferring either one leaves the same frame.

When explicitly run, the optional `chromium-*-hardware-extended` profiles require a real secondary
display; equal scale factors are supported. On 2026-09-07 the owner removed the
physical mixed-DPI acceptance requirement because suitable hardware is unavailable.
Deterministic scale/geometry tests cover that data boundary; they do not establish
physical mixed-DPI behavior. Their native-window phase reuses the
persisted three-tab Chromium namespace, selects that display through visible
UI, and drives retained AppKit controls on macOS or bundled Chromium controls
on Windows for drag, resize, maximize, fullscreen, and minimize. Missing
hardware is `BLOCKED`/`NOT_RUN`, never a synthetic pass. Read-only evidence
compares native display id, bounds, work area, scale, and presentation with the
Rust-published display topology.

The scheduled hardware workflow runs those profiles explicitly with
`pnpm run test:e2e:desktop:chromium:macos-appkit:hardware` on its macOS AppKit
runner and `pnpm run test:e2e:desktop:chromium:windows:hardware` on its Windows
runner. Historical Tauri v22 `extended` evidence remains separate;
one platform cannot establish the other platform's verdict.

Run profiles with `pnpm run test:e2e:desktop:smoke`,
`pnpm run test:e2e:desktop:full`, or
`pnpm run test:e2e:desktop:extended`. The runner reads its phase list from the
manifest, resolves the aliases to the host platform, launches the real
debug-feature Electron app and rejects unknown profiles. No command launches
the retired Tauri shell. Product builds remain checked for E2E-control isolation.

The two Chromium foundation profiles run with
`pnpm run test:e2e:desktop:chromium:macos-appkit` and
`pnpm run test:e2e:desktop:chromium:windows`. Each profile retains its isolated
shell gate and now owns one platform-scoped half of the same P0 Game lifecycle:
the test rejects an invalid URL, creates and edits through visible UI, restarts
into the same user-data namespace, verifies Core and read-only SQLite
continuity, cancels a delete, and then visibly confirms deletion. A
`coverageGroup` pairs those separate macOS AppKit and
Windows target verdicts; neither target may stand in for the other. These
profiles also own paired P0 Role migration-reset phases. An E2E-only native
entry first creates a real retained-v22 Role, its visible Open action proves the
Core migration gate, and the visible role menu plus confirmation dialog perform
the explicit reset. The test correlates the exact Chromium clear receipt with
the atomic `v23Ready` journal. That receipt is emitted only after a fixed-mode
fresh child reopens the exact Rust-owned role path, receives Chromium's
whole-store clear acknowledgement, flushes and reads back an empty cookie store,
drains its Session, and reaches native-confirmed clean exit plus pipe EOF. The
journey then launches the Role in the target native host and repeats the visible
launch after restart. These foundation profiles still do
not establish complete Game Window, input, macro, or v22 parity, and they do not
inherit any v22 journey verdict.

The same two Chromium profiles separately execute a shared visible-UI P1 app
CRUD chain. Each platform edits and duplicates Role, Workspace, and Macro
definitions, selects a Workspace layout, reorders Role and Workspace cards with
real WebDriver pointer input, cancels and confirms destructive bulk operations,
observes reverse-dependency rejection before ordered cleanup, and proves the
empty persisted result after a final process restart. Their SQLite artifacts
retain exact ordinal and dependency evidence; neither platform's verdict is
used for the other target.

They also execute paired P0 Quick Access phases. The shared spec opens and
closes the palette from the sidebar and the real main-window shortcut, then
sends Command+K on macOS or Ctrl+K on Windows to the actual managed Role
Chromium page. Main-side input interception proves the game page never receives
K. Escape restores the exact originating runtime tab and focus, while a
successful destination keeps main-window focus. Visible pin, recent, restart,
unpin, and clear actions are correlated with read-only persisted evidence. The
macOS verdict retains the AppKit tab host; it does not replace native chrome
with renderer HTML, and the separate Windows verdict cannot satisfy it.

The profiles then run paired P0 Settings-persistence phases against that same
Role and Macro state. Visible Preferences controls select Light theme and Game
Window close/startup behavior; visible Interface controls hide the in-game
Macro tool, badges, and click markers. A visibly edited delay-only Macro still
starts and stops from its visible app control before and after restart, proving
scheduler/UI availability without claiming Windows trusted-input delivery. UI
state, typed read-only Core evidence, and final SQLite evidence must agree. The macOS half additionally
observes the retained AppKit Chromium host after launch; Windows keeps a
separate bundled-Chromium verdict.

The paired P0 Macro-UI phases then create a second Role-assigned Macro from the
visible role group. Its recorder must reject Command+K on macOS or Ctrl+K on
Windows with the dedicated reserved-shortcut message. Visible mind-map node
focus is sampled across animation frames and must remain stable while every
node and focused-edge computed filter stays `none`; grouped and flat tables plus
their selection toolbar are exercised before the visible Start and Stop actions.
The persisted Macro contains one 60-second delay step so both targets prove
scheduler/UI availability without sending a native input effect. Read-only
runtime and SQLite evidence bind the macOS verdict to retained AppKit Chromium
and keep the Windows bundled-Chromium verdict separate. This Macro-UI journey
does not itself claim native effects; the following dedicated phase owns them.

Both profiles then run the shared P0 Chromium Macro native-effect phase. The
spec visibly creates one Role-assigned KeyA/left/middle/right Macro, opens the
managed Role, and clicks Start in the main Macro UI. Core's Focus action must
move the exact Role host to foreground and acknowledge native readback before
any effect; this is not a pointer-focus race or an E2E focus control. The local
fixture then requires exact trusted keydown/keyup and mouse button/buttons
transitions plus click, auxclick, and contextmenu semantics. The long final
delay keeps the run available for a visible Stop action. macOS keeps its AppKit
adapter and native chrome. Windows additionally requires ABI-v3
`parentWasForeground` evidence and the hosted physical gate. The following
dedicated `chromium-macro-background-tab` phase replaces
`MACRO-BACKGROUND-TAB-004` independently on both platforms: visible shortcut
input holds Digit2 on Role A, Role B becomes the sole visible/focused sibling,
and a second visible shortcut starts trusted input on hidden A without selecting,
showing, or focusing it. Read-only native/Core evidence must preserve the exact
parent, tab order, owner, generations, visible Role B, and final input neutrality;
Windows additionally proves same-owner held-key continuity and a trusted hidden
KeyB in the ABI-v3 physical probe.

Both Chromium profiles also run one shared system-Settings phase with separate
platform verdicts. It enters every section through visible sidebar controls,
proves the retired high-refresh selector is absent on both platforms, inspects
font-preview layout, cancels before portable export crosses into a native save
dialog, verifies the unpackaged updater boundary, and opens then visibly closes
a legal document. Separately, the visible Export diagnostics action crosses the
typed production bridge into the unique native save dialog owned by the exact
application PID. macOS and Windows OS automation cancel their respective dialog,
then the authenticated E2E-only read bridge returns a bounded production-call
journal whose exact new observation must contain typed outcome `null` and zero
Core `diagnosticsExport` invocations. Both profiles assert the retired performance
measurement and cancellation controls are absent. A read-only Core inspection
confirms retired performance preferences are absent from current settings.

The paired P1 Chromium application-recovery journeys use three phases in one
standalone user-data namespace and the same visible-UI spec on both targets.
The seed phase creates one permanent Game Window containing a two-Role
Workspace, writes distinct cookie and LocalStorage markers through trusted
clicks in the actual managed Chromium pages, and reaches the normal event-bound
clean lifecycle terminal so the durability precondition never depends on a
timer or test-only flush. A fresh force phase visibly reopens the saved window,
proves both isolated Chromium Sessions already contain their markers, records
the read-only main PID, and force-terminates that exact process. SQLite must
transition through clean, exact `cleanExit: false` one-window live cohort, then
clean again. The final phase clicks the visible dashboard Restore session action
and proves the same marker and path identities. macOS evidence additionally
binds every phase's window and tab to the retained AppKit native host; Windows
produces a separate bundled-Chromium verdict and cannot satisfy the AppKit gate.

Two further paired recovery replacements extend that event-bound pattern. The
mixed-runtime journey cleanly seeds one Role tab beside a Role/Web Workspace
tab, visibly Shows it before exact-PID termination, and visibly Restores it.
Read-only evidence binds the exact schema-v2 cohort to isolated per-Role
Chromium paths and to the persistent global-Web content Session without
confusing it with the memory-only Rion web-chrome Session. The window-recovery
journey cleanly seeds two windows and three Role tabs, visibly Shows both before
termination, visibly Restores and activates every native tab before a second
termination, visibly Discards that exact cohort, and finally visibly Shows the
unchanged dormant definitions. Every terminal phase requires an empty
restore-in-progress cohort. Both journeys require each restored native window's
display identity to belong to the current Electron topology; deterministic unit
coverage separately removes a saved modern display and proves primary-display
remapping plus work-area clamping. macOS must report the retained AppKit host
and identity throughout; Windows reports an independent bundled-Chromium verdict.

The same profiles pair
`CHROMIUM-MACOS-APPKIT-WORKSPACE-WEB-SLOT-016` and
`CHROMIUM-WINDOWS-WORKSPACE-WEB-SLOT-016` under one replacement group. Their
shared spec creates a mixed Rion Website plus Role Workspace from visible slot
controls, confirms Website has no editor settings, opens the Rion entrance, and
navigates to the fixture through the visible Rion address control. Ordinary
`target=_blank`, platform Cmd/Ctrl+click, and middle-click actions must all
navigate the owning Website slot with normal history and zero popup hosts; the
visible Back control must return to the source page before continuation is
checked.
The remote surface must read back the Rust-resolved persistent global-Web path,
the external Rion chrome surface must read back an in-memory local-shell session,
and neither may alias the managed Role session. A real CoreGraphics pointer drag
targets the retained AppKit splitter on macOS; a real WebDriver pointer drag
targets the bundled-host separator on Windows. Read-only native/Core history and
SQLite then prove the exact resized layout, per-slot last URL, session marker,
and restart continuation. Contained fullscreen is deliberately excluded because
`WORKSPACE-WEB-FULLSCREEN-005` owns that independent verdict.

That verdict is replaced by the paired
`CHROMIUM-MACOS-APPKIT-WORKSPACE-WEB-FULLSCREEN-017` and
`CHROMIUM-WINDOWS-WORKSPACE-WEB-FULLSCREEN-017` journeys. Their shared spec
clicks the real controls in the remote global-Web Chromium document and submits
Escape through an exact-PID native keyboard event after WebDriver proves that
the target Chromium document owns focus. Before the first strict fullscreen
snapshot, the exact native tab must report ready; Role running and host visibility
can precede Workspace readiness. Read-only evidence must show the Rion-owned local
chrome hidden while remote content exactly fills its existing slot, with the
Core revision, sibling Role bounds, window bounds, and window presentation
unchanged. The same visible flow repeats inside a Core-admitted controlled
popup opened by a real Shift+left click. The popup is Electron's original
`BrowserWindow`/WebContents on both platforms, with the exact native parent,
Session and trusted hostname title; macOS separately proves that the parent Game
Window retains its AppKit identity. A named OAuth fixture also proves non-null
WindowProxy, connected opener, cross-origin provider, same-origin callback,
storage event, postMessage and automatic `window.close()`. Both website exit and
Escape restore the paired projection, and the restart phase proves this transient
presentation never became durable state. Windows retains a separate CI verdict.

The same paired popup verdict also holds a second navigation at native-ready,
then closes its exact parent tab through the visible AppKit/Windows control.
Detached evidence must bind the original popup/open-operation identity and full
parent generation fence to Core's `nativeClosed`, `parentRetired`,
`nativeDestroyed`, operation-terminal, and lifecycle-terminal receipt. The
fixture's transport-cancel event is corroboration only. This exact terminal
journal permits `popup=supported`; macOS and Windows profile executions remain
independent release gates.

Those same two phases also own the paired P1
`CHROMIUM-*-WORKSPACE-WEB-SECURITY-POLICY-027` verdict before the parent tab is
retired. The primary actions are visible clicks in the actual remote global-Web
document: one geolocation request, one attachment the page starts by itself after
the click, and one attachment the click requests directly. The exact
persistent Chromium Session's read-only journal must prove the canonical
origin, `geolocation`, and `callback=false`, then the attachment URL plus
`will-download/defaultPrevented=true`. The fixture's held response must observe
transport cancellation as corroboration. Absence of a downloaded file, elapsed
time, or a fixture-only event cannot establish the policy result. Capabilities
remain `permissions=degraded` and `downloads=disabled` for Role pages, matching
the stable v22 deny semantics. The directly requested attachment must instead
record `defaultPrevented=false` and arrive with its exact bytes; the E2E build
supplies the save path that the operating system's dialog otherwise asks for.
This paired journey neither claims nor substitutes for file
upload parity. macOS still binds the result to its retained AppKit host, and the
Windows result remains independent.

Those phases also own the paired P1
`CHROMIUM-*-WORKSPACE-WEB-FILE-UPLOAD-028` verdict. WebDriver clicks the real
visible remote file input while an OS helper concurrently selects one bounded
fixture through the unique native chooser owned by the exact app PID. macOS
requires the retained AppKit `AXDialog`/`AXSheet` and native Go plus Open/Choose
actions; Windows requires the one `#32770` dialog, file-name AutomationId `1148`,
and Open AutomationId `1`. The page must report a trusted change plus the exact
filename, byte count, and SHA-256, and detached evidence must bind those values
to the artifact-local fixture path. The native liveness deadline is failure-only.
This paired verdict changes `fileUpload` to `supported`; it does not weaken the
independent permission/download policy or replace the macOS AppKit host.

The `chromium-daily-tools-seed` and `-restart` phases own five paired P1 journeys
for the everyday tools around a running game: `ROLE-ORGANIZATION-096` (notes, tags,
opening, stopping and reopening several Roles, undoing a deletion),
`MACRO-LIMIT-HISTORY-SHARE-097` (templates, run limit, run history, share codes),
`WORKSPACE-CELL-TOOLS-098` (own websites, find in page, an enlarged cell),
`DATA-BACKUP-099` (manual backup and restore), and `DESKTOP-PREFERENCES-100`.
They run in their own user-data namespace. Desktop notifications, the login
item, the global window shortcut, and the operating system's save dialog leave
the app, so focused tests cover them instead.

`chromium-extensions-seed` also owns the paired P1 `EXTENSION-PAGES-101` verdict:
with the store-installed AdBlock running in a Role, it opens the popup and options
page from the Extensions editor and again from the in-game menu. The separate
`chromium-background-frame-rate-seed` and `-restart` phases own the paired P1
`BACKGROUND-FRAME-RATE-102` verdict. They count frames in two visible game pages
through Electron main, because selecting a WebDriver target can move the keyboard
focus that decides the rate.
`chromium-extension-import` owns the paired P1 `EXTENSION-IMPORT-103` verdict. It
chooses a ZIP in the real file dialog, proves that its content script runs in a
Role, then cancels and confirms a newer file. It needs no network.

Three further paired Workspace groups replace `WORKSPACE-WEB-ONLY-006`,
`WORKSPACE-SHARED-ROLE-003`, and `WORKSPACES-RECOVERY-002`. Their primary
actions remain visible Web/AppKit/Windows controls; E2E-only APIs only read
Core/native evidence or gate the fixture. Web-only seed/restart share one
durable namespace, while shared ownership and navigation recovery each use an
isolated namespace. Evidence requires the AppKit retained-host identity on
macOS and bundled-Chromium identity on Windows, exact owner generations and
topology revisions, Role-scoped failure status, SQLite definitions, a clean
terminal journal, and two independent platform verdicts.

On macOS, `native-non-client` in these main-renderer assertions names Electron's
native drag-region integration. It is not evidence for runtime Game Windows.
Those windows must continue to prove the retained AppKit controller, native tab
chrome, gestures, focus, fullscreen, traffic lights, and Chromium-surface
attachment through native-host observations and visible native actions.

`CHROMIUM-MACOS-APPKIT-APPLICATION-SHORTCUTS-030` and
`CHROMIUM-WINDOWS-APPLICATION-SHORTCUTS-030` share one focused-runtime proof.
The native Command/Ctrl+N accelerator first creates one observably empty Game
Window. Visible Quick Access then launches a fixture Role into that exact
window, making the retained AppKit window on macOS or bundled host HWND on
Windows the foreground owner. Zoom, reset, and fullscreen input uses the
`focused-runtime` OS-input mode, which never enumerates or activates a fallback
launcher window: macOS requires the exact PID to be frontmost with one matching
AX focused/main window, and Windows requires `GetForegroundWindow` to resolve
to the exact PID. The token-authenticated read-only E2E endpoint must show a
monotonic per-window Core zoom-receipt sequence, equal Core/executor window
factors, exact Role/global-Web factor readback, zero popup surfaces for this
fixture, stable native host identity, and an unchanged main BrowserWindow zoom
and fullscreen sentinel. Debug controls may create the Game and Role fixture;
they do not perform the shortcut or replace the visible Quick Access launch.

`CHROMIUM-MACOS-APPKIT-RUNTIME-TAB-RELOAD-031` and
`CHROMIUM-WINDOWS-RUNTIME-TAB-RELOAD-031` reopen the platform's visible tab menu
for each of two consecutive Reload actions. macOS right-clicks the exact retained
AppKit radio tab from its native anchor and presses its real NSMenu item; Windows
uses a real right-click and the bundled host context-menu item. The second
selection must come from a newly rendered menu/projection, never replay the first
capture.
Read-only evidence binds both exact source fences to Applied EventBound
`inputReady` receipts, monotonic document and navigation identities, resumed
native/Core input, unchanged tab/window/Role-surface/AppKit host identity, a
surviving pre-existing popup, and an initially empty shell-error journal. The
token-authenticated E2E harness then arms one exact window/tab failure without
performing the action; a third visible menu selection must publish exactly one
classified shell error without changing the document, owners, or popup, and a
fourth visible selection must recover successfully. A Reload whose navigation
never commits follows: the fixture answers the next Role page request with 204
No Content, and the visible selection must terminalize as Failed
`ELECTRON_ROLE_RELOAD_DOCUMENT_RETAINED` with a submitted, input-resumed,
not-restart-required receipt whose before and after documents are the running
one, an unchanged fixture page token and Role/host/popup identity, Core Macro
readiness, and exactly one classified shell error; a final visible Reload must
commit a new document. A page `beforeunload` cancellation is lower-layer-covered
only: ChromeDriver's DevTools session on the Role page intercepts the
beforeunload prompt and accepts it, as WebDriver requires, so the harness would
observe a committed Reload rather than Electron's default cancellation. This is
a v23 Chromium journey; stable Tauri v22 intentionally has no controlled-reload
UI or command.

`scripts/electronAppKitRuntimeProbe.cjs` is a lower-layer, standalone native
adapter probe, not a Chromium product-journey verdict. With
`RION_STUDIO_DESKTOP_E2E_BUILD=1`, it attaches a sandboxed Chromium
`WebContentsView` to an Electron `BaseWindow` and reads back retained AppKit tab,
traffic-light, accessibility-action, background-focus, close-button,
single-page popup suppression, and fullscreen-toolbar evidence. Without that
exact build flag, the same probe
fails if any desktop-E2E N-API method is present, establishing production-addon
surface isolation. Neither result substitutes for a full Game Window journey
through the renderer, Core topology, session owner, and runtime host.

`CHROMIUM-MACOS-APPKIT-FULLSCREEN-TOOLBAR-012` and
`CHROMIUM-WINDOWS-FULLSCREEN-TOOLBAR-012` are paired under one coverage group.
The macOS phase clicks the standard View menu and retained AppKit traffic light;
the Windows phase clicks the Settings switch and invokes the native View-menu
fullscreen item with its visible Alt+V, F mnemonic. Function-key Macro journeys
exercise F1–F12 and Ctrl+F1–F12 through physical input, requiring one complete
Macro output per chord, neutral cleanup and unchanged native presentation.
On macOS, retain the native sender, CGEventSource and posted function-key events until those
exact receiver assertions acknowledge the invocation. A nonce binds submitted,
received and completed messages; actual normal child close is also required.
The existing 15-second native-process boundary can only fail an unknown receipt;
submission or elapsed time never proves delivery, and no input is retried.
Both move the real WebDriver pointer to the physical reveal edge and consume an
E2E-only, token-authenticated observation history. That history must bind a
nonempty live Role/tab set to exact Core/native generation and topology fences,
prove hidden, revealed, pinned, reverse-live-update, and terminal normal states,
and retain the auto-hide preference across a clean restart. It never mutates
runtime state or substitutes for any primary action.

The visible-tab seed uses the same receipt for its KeyY press and keeps that
sender alive through the trusted page keydown and keyup: a one-shot sender exited
before the WindowServer delivered the key, and neither AppKit nor the page saw it.
The macOS held-key overlap journey uses the same nonce-bound receipt for Digit2
followed by Digit3. Both exact senders and their native sources and posted key
events remain alive through the original trusted Digit3 keyup and Core-held
consumer assertions. Linked cancellation retires each exact child and joins
receiver work and child termination before rejecting; a late receiver cannot
acknowledge canceled input, and an unknown physical input outcome is never replayed.

The Electron foundation build substitutes dedicated E2E main and preload entry
points. Before loading the production main entry, that E2E main may seed the
retained-v22 reset precondition through the native Core binding. The renderer
bridge remains observation-only except for explicit fixture setup and classified
failure preconditions: it is available only in a non-packaged build,
accepts only the exact main-renderer file URL, requires the per-run 256-bit
session token, checks the exact host target, and exposes only bounded setup,
failure-arm, and coherent runtime inspection contracts. Production
Electron entry points, addon APIs, preload output, and ASAR do not import or
package this control. Legal acceptance, validation, create/edit/delete, launch,
and Clear saved data remain visible UI actions.

After the production rebuild and static package verifier pass, CI reruns the
same shell assertion from the final executable with
`pnpm run test:e2e:desktop:electron:packaged -- --app <bundle>`. The packaged
gate verifies the ASAR renderer, sandboxed preload bridge, Rust Core snapshot,
and target-specific gesture projection. On macOS its Chromium profile uses an
artifact-local `CFFIXED_USER_HOME`. On Windows the gate runs inside a temporary
local-user profile whose HKCU and OS Known Folders supply the real Roaming AppData,
Local AppData, and UserProgramFiles paths; changing `APPDATA` or `LOCALAPPDATA`
alone is not isolation. The temporary-user root command is assigned, while
suspended, to a kill-on-close Job Object, and the gate rejects any active process
left when that command exits. The packaged product still rejects
`RION_STUDIO_USER_DATA_DIR`. The ASAR verifier independently rejects source
maps, missing entry points, WebDriver packages, and renderer E2E navigation
markers, so running an E2E build earlier in the job cannot contaminate the
shipping archive unnoticed.

PR smoke is a required, non-advisory macOS and Windows check. The full hosted
profile is required for `main`, release candidates, and manually dispatched
rebuild validation; non-release branch pushes may keep it advisory. Product
failures are never auto-retried. Extended runs remain fail-closed when explicitly
scheduled or dispatched on provisioned hardware: `BLOCKED` or an incomplete
platform is not success, but unavailable hardware runners do not block release.

`CHROMIUM-MACOS-APPKIT-MACRO-STANDBY-RECOVERY-023` and
`CHROMIUM-WINDOWS-MACRO-STANDBY-RECOVERY-023` replace the standby recovery
journey with one shared Chromium spec. Macro Start and Stop remain visible UI
actions. A token- and sender-fenced E2E signal emits synthetic suspend/resume
on Electron's real powerMonitor object. The E2E observer requires exactly one
installed production listener to enter the serialized lifecycle lane and awaits
that listener's exact Core-backed promise; absent or duplicate listeners fail,
with no direct-controller fallback. This exercises the native application's
power-event ingress, not actual OS sleep, hardware wake, or driver recovery.
A separate read-only journal
observes trusted-input requests and native receipts without becoming a success
source. The verdict requires held-key cleanup and proved input neutrality,
Macro terminality, disabled Start throughout suspension, and a new run/input
epoch after wake. macOS additionally binds the two-tab result to the retained
AppKit host. Windows explicitly reselects the Role before the wake restart,
while its separate ABI-v3 physical gates prove both exact foreground and hidden
background delivery; neither result is simulated by the standby signal.

The macOS owner does not require manual sleep/wake assistance. When unattended
wake scheduling is unavailable, retain that physical limitation and maximize
automated event/behavior coverage instead: repeated and duplicate power events,
cleanup-before-wake serialization, stale failed acknowledgements, rejected wake
and later recovery, and disposal during both successful and failed cleanup.
Deterministic cases explicitly cover darwin and win32, but do not constitute
Windows native acceptance. An old request cannot resolve with a newer pending
projection; it terminalizes as superseded/disposed while the original Core error
remains observable. No real-sleep PASS may be inferred from these tests.

## Journey authoring

- Add one stable journey ID per independently reportable user outcome. P0/P1
  entries must name an existing spec, both required platforms, a profile/gate,
  every phase required to establish its verdict, and success plus any applicable
  failure, cancellation, or restart outcome. A journey passes only after all of
  those phases have successful evidence; a focused run reports missing evidence
  as `NOT_RUN` instead of inferring success.
- Put a `[journey:JOURNEY-ID]` marker in the owning spec. Run
  `pnpm run check:e2e-coverage`; missing files, markers, platforms, profiles,
  duplicate IDs, low targets, and feature UI gaps fail CI.
- Perform the primary action through visible UI. `rendererCall` and debug-only
  native controls may create deterministic preconditions, inject a controlled
  fault, or read authoritative state; they may not substitute for the action
  being tested.
- In Role session isolation, explicit reset, and app recovery, hover the exact
  entity card and select its existing labeled action trigger by presence. Wait
  for positive displayed and clickable receipts on that same control before
  clicking it once. An initial hidden observation does not make an existing
  hover-revealed control absent; a failed readiness wait remains a failure.
- Wait for authoritative renderer/native events or persisted evidence. Do not
  use elapsed time as success. External OS boundaries may be declared `BLOCKED`,
  which deliberately fails gated runs.
- Preserve `report.json`, failure screenshots, frontend/backend logs, the event
  transcript, fixture log, and read-only SQLite snapshots/query output for every
  phase. Artifacts are retained for 14 days on hosted CI and 30 days on hardware
  runners.

Windows runtime profiles normally sit beside that evidence under
`.desktop-e2e-artifacts/.u-<hash>/`, with hashed run and phase segments so the
deepest file Chromium creates stays inside Windows' 260-character `MAX_PATH`.
When the checkout itself is too deep to leave that room — a git worktree costs
roughly 45 characters over a plain clone — the runner moves the profiles to
`<temp>/rion-e2e/<hash>` instead and prints where they went. The overflow it
avoids is silent and easy to misread as a product defect: Chromium creates every
file that fits and abandons the rest, so an extension's settings store keeps its
`LOCK` and `LOG` but loses `MANIFEST-000001`, `chrome.storage` fails to open for
every extension in the run, and the phase fails wherever it first depended on
extension state. `RION_STUDIO_E2E_USER_DATA_ROOT` overrides the location and
keeps readable phase names. `pnpm run clean:artifacts` only removes profiles
kept inside the checkout.

## Agent change contract

Every user-visible implementation handoff must list affected journey IDs and the
macOS/Windows profiles actually run. New visible behavior updates the manifest and
its E2E in the same change. If E2E is genuinely inapplicable, use exactly one of
`internal-only`, `compile-only`, or `lower-layer-covered`, and include the focused
lower-layer evidence. A platform that was not executed locally must be called out
as pending its required CI gate.

Windows native and multi-display procedures are indexed in
`docs/validation/README.md`. Full and extended evidence must bind to the same
exact SHA, and `BLOCKED` never establishes cross-platform completion.

P0 and P1 are fully automated. The full profile performs primary actions through
visible UI and uses the local runtime fixture only to hold or fail exact navigation
boundaries. The P1 quit-guard journey enters through the real OS-native
Command-Q/Ctrl-Q path and observes the visible unsaved-change decision. P2 planned
entries record other expensive native work without inflating P0/P1 coverage.
Current planned extended work includes complete portable import/export, Chrome
profile import, font installation, diagnostics-export completion beyond the
exact native cancel journey, staged updater installation, remaining tray/menu
behavior, and native window controls.


Native Electron integration also probes Local Font Access using the exact bundled
runtime and isolated sandboxed fixtures. It checks automatic enumeration,
reload, denial, child-frame exclusion, navigation and distinct WebContents
ownership, and records differences from the Rust provider. Both native CI jobs
upload JSON evidence. This compatibility experiment does not change production
font permission policy or establish a completed cross-platform adoption gate.


Native file-upload failures retain the exact phase screenshot. The macOS driver
also writes a bounded `macos-native-file-dialog-failure.json` when an expected
chooser item cannot be found; it excludes remote Web content and exits with a
failure status instead of raising a Swift fatal error. This diagnostic does not
replace a visible file-input click, native chooser selection or page file-digest
verification, and does not authorize handling system permission prompts.

## Web App DRM permission evidence

The `WORKSPACE-WEB-SECURITY-POLICY-027` journeys on both Chromium profiles
exercise a visible DRM capability button in an E2E-only HTTPS fixture served
through the exact global-Web Session protocol handler. The fixture forwards only
its reserved local test origin to the local fixture server; production builds
install neither this handler nor certificate exceptions. Policy version 2
records native DRM decisions independently of the EME promise. Stock Electron
may reject an unavailable key system before any permission callback; that must
be recorded as `NotSupportedError`, never playback success. Platform-explicit
unit tests cover allowed HTTPS origins, rejected origins and isolated sessions.
Real iq.com video playback, account entitlement, codecs and license acceptance
remain separate manual evidence. No CDM or alternate Electron build is installed
by these journeys.

### Terminal cleanup observation

Workspace cancellation and Macro terminal-cleanup journeys observe the original
Core effect continuation, not its admission. A diagnostic callback must never
replace that continuation or turn a snapshot/readback failure into the native
effect's result. Tab destruction must complete before the workspace test waits
for both exact Role retirement projections.

For tab, window and Quit cleanup, the fixture records keyboard edges and consumer
pressed codes synchronously in a bounded, document-local journal. The E2E-only
close observer reads the original frame once before `closeRole` retires the
overlay and WebContents; it fences Role, surface generation, frame, document and
fixture origin. The resulting `electron-fixture-keyboard-terminal.json` is
independent of the page's HTTP event queue. Missing, replaced or truncated
consumer evidence fails acceptance even when the input receipt says applied.
The observer never injects keys, retries readback, or waits for HTTP. Production
input/drain ordering is also tested without this observer. These hooks are
excluded from production builds and add no public renderer capability.
