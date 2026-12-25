# Chromium Runtime Migration

## Status and scope

The owner authorized Electron as the sole repository runtime and retirement of
Tauri/System WebView on 2026-09-09. The final configuration delta and cleanup
are complete; the former acceptance backlog is retired, not marked PASS.
See [the exact-source completion evidence](chromium-migration-execution-ledger.md).
No publication, merge, credential change, or new release infrastructure is part
of the cleanup. Historical migration evidence remains in immutable Git history.

The ownership, security, data migration, and event-topology contracts below
remain requirements of the Electron product. There is no engine selector or
live Tauri fallback. Previously published v22 packages may be consumed only as
legacy installation/data sources.

## Target ownership

- Rust remains the authority for SQLite state, filesystem policy, managed role
  stores, operation identity, revisions, cancellation, receipts, diagnostics,
  macro orchestration, update verification, and terminal outcomes.
- `crates/rion-node` exposes that authority to Electron through a narrow
  Node-API boundary. It serializes existing shared contracts and does not create
  a second domain model in TypeScript.
- `crates/rion-appkit` owns the reusable macOS runtime-window/tab controller and
  its engine-neutral C ABI. Chromium links this retained controller; the retired
  Tao/WKWebView event adapter is removed.
- The old System WebView probe now returns an unavailable compatibility response.
  Its Cargo feature and native engines are removed. The Chromium addon retains
  AppKit and QuartzCore while linking neither WebKit nor WebView2.
- Electron main owns application lifecycle and non-serializable Chromium
  handles: `WebContentsView`, `WebContents`, and `Session`. The Windows adapter
  also owns its Electron native runtime windows. macOS retains the AppKit-native
  runtime window, tab presentation, gestures, and trusted-input boundary; its
  adapter coordinates Chromium handles with Rust-owned AppKit state.
- The sandboxed preload publishes only the typed `window.rionStudio` bridge.
  Renderer code cannot import Electron, Node.js, Tauri internals, or browser
  automation clients.
- Windows may continue to use the shared renderer tab chrome. macOS continues to
  use its AppKit-native tab chrome and must not be downgraded to HTML chrome.
  Game pages render through isolated Chromium content handles; the `<webview>`
  tag is not part of the target architecture.
- A shell-side registry maps Rust-issued logical IDs and generations to native
  objects. Rust events initiate projection changes, and shell acknowledgements
  return exact operation IDs and revisions before Core terminalizes work.

## Development renderer assets

`pnpm dev` builds Rust and runs `build:renderer` before starting electron-vite
watch/dev mode. The application renderer uses the loopback dev server; the
Workspace Web navigation row, Role placeholder, and Windows runtime host load
local documents from `out/renderer` on both supported platforms. electron-vite
dev builds main/preload only and serves renderer sources over HTTP, so it cannot
supply those local documents. Always build the complete renderer input set,
including emitted CSS, JavaScript, and images, instead of relying on output left
by a previous production/E2E build. The renderer verifier checks all four HTML
entries and their referenced local assets before the development app starts.
All five preload entries are also emitted; dev then rebuilds/watches them.
The workspace entrance itself is bundled into main from the generated HTML and
served by `rion-start`, while application icons use tracked `build` assets.
Local document changes take effect after restarting `pnpm dev`.

Navigation failure logs retain the local document identity, URL scheme and
Chromium symbolic error without recording private URLs or filesystem prefixes.
Workspace slot terminals retain operation/tab/slot/surface/load generations and
the failure code even when healthy siblings allow the overall launch to finish.
Diagnostics distinguish unavailable legacy producers from projection failure
code/message; unavailable fields remain unknown, never fabricated healthy data.

## macOS AppKit retention

The v23 macOS cutover replaces WKWebView only. Existing AppKit ownership of game
windows, native tab chrome, traffic-light geometry, window gestures, focus,
fullscreen/presentation transitions, display placement, and trusted input is a
hard compatibility boundary. A dedicated Rust/Node-API AppKit adapter retains
those native identities and exposes only bounded attach/layout/focus/close events
for Chromium content. Electron main must fail closed if that adapter is absent or
returns a stale window, tab, role, generation, or lifecycle revision.

Windows uses its own Electron/Chromium host adapter. The two adapters implement
the same revisioned Core effect contract, but their native UI ownership is
intentionally different and must be exercised by separate desktop E2E profiles.

The macOS attachment sequence is explicit:

1. Electron creates a Chromium compositor host without renderer-owned tab chrome
   and obtains its native `NSView *` handle through the locked Electron API.
2. The Node-API adapter resolves that view's owning `NSWindow` on the AppKit main
   thread and installs the existing `RionRuntimeTabsController` before the window
   becomes visible.
3. AppKit action and content-layout callbacks cross the Node-API boundary with
   the logical window ID, native generation, and lifecycle revision. Chromium
   `WebContentsView` bounds follow the accepted AppKit content-layout projection;
   JavaScript must not recreate traffic-light or tab-strip geometry.
4. Teardown first fences new callbacks, detaches and flushes every Chromium
   surface, destroys the exact AppKit controller on the main thread, observes the
   native host close event, and only then acknowledges the Core effect.

Native calls retain a scoped controller and callback-context lease without
holding the lifecycle mutex across AppKit. Synchronous resize/layout callbacks
may acquire another lease; content-layout reads never acquire the projection
mutex held by an outer native mutation. Retirement immediately fences callbacks
and new leases, while existing calls retain both resources until they return.
An operation rechecks live ownership before reporting success. The last lease
releases the exact controller on AppKit main; native-host close acknowledgement
remains a separate required event.

An absent adapter, a non-main-thread AppKit call, a malformed native handle, a
missing owning window, or a stale identity is a terminal non-success. The macOS
factory must not fall back to the Windows HTML host.

## Chromium security baseline

Every application renderer and embedded game page uses context isolation and a
sandbox. Node integration is disabled. A process-lifetime policy is installed
once for every exact Chromium `Session` identity before that session can own a
surface. Permission checks and requests, device access, display capture,
Bluetooth pairing, and downloads are denied synchronously. The one download
exception is a Workspace Website download that carries a user gesture: Chromium
then shows the operating system's save dialog, so a page never picks the path.
Role pages, popups, and gestureless Website downloads stay denied. The permission
exceptions are main-frame Async Clipboard writes (`clipboard-sanitized-write`;
reads stay denied), HTTPS `mediaKeySystem` access and a user-activated main-frame
`fullscreen` request in the dedicated global-Web Session; `disableHtmlFullscreenWindowResize` contains it to the exact
native viewport and the owner-fenced Chromium events drive its projection. The application
rejects invalid server certificates and implicit client-certificate selection;
remote pages cannot turn either failure into an interactive bypass. Chromium
safe-dialog protection remains enabled for every privileged and unprivileged
content surface.


Workspace presentation in v38 uses AppKit ABI 11. Native attachment and network
readiness are separate events: paired Website content and local chrome publish
attachment with exact tab, slot, attempt, surface generation, and host evidence.
Core resolves all slots but projects only attached surfaces. Bounds, visibility,
and zoom are valid during loading; navigation retains its readiness fence. Late
load completion cannot restore launch-time selection, geometry, or visibility.
Cancellation revokes attachment evidence immediately, and both failed and
cancelled mounts require exact native retirement before another attempt.

The current runtime contract 41/AppKit ABI 13 retains the existing background
projection. Each workspace has one content-area background owner. AppKit uses a
retained container created with the native host, with an internal NSVisualEffectView
for material or a solid black fill. The initial Core-provided mode is applied via
the existing native projection API and revision ledger before first presentation.
The same container autoresizes to the content root even without a Core projection,
remains below content across fullscreen transitions, and stays outside the native
titlebar. Splitters handle input and feedback without painting gaps. Compensation
restores the confirmed mode and content projections while background coverage
always follows the current root size. Windows initializes the mode before show
and pins its single local background to the client area.

The macOS BaseWindow enables transparent composition at creation and keeps its
native frame; Electron's public window-button visibility API restores the native
traffic lights before AppKit attaches. Its root content View is clear. Merely
clearing NSView colors leaves Chromium's opaque compositor retaining uncovered
pixels. No Chromium private view class is overridden.

Electron main creates Role, Website, local Website toolbar, and placeholder
WebContentsViews with a transparent native background before attachment or
navigation. Initialization failure closes the unmounted WebContents. This does
not modify document CSS: transparent document regions reveal the workspace,
while websites and games retain their own opaque paint. Windows retains Mica,
a non-transparent resizable HWND, and its single local content background.
The main application window follows the same rule: frameless, never
transparent. A layered Windows HWND forfeits the DWM drop shadow, the Windows
11 rounded corners, and the backdrop material at once, so transparency buys
nothing a frameless host wants. `windowsMicaSupported` reads the capability
from the OS build once, the window requests `mica` only when it holds and an
opaque base colour otherwise, and the renderer mirrors that exact decision
through `getWindowsMicaEnabled` into `data-windows-mica`, so the translucent
shell surfaces never paint over a bare window.

The Windows caption is an ordinary draggable region in the host document, not
native non-client area. Electron unions each `drag` rect into the window's
region and differences each `no-drag` rect in document order, so a `no-drag`
rect subtracts whatever the caption already claimed. Only leaf controls may
declare `no-drag`: the window controls and the individual tabs. A `no-drag`
flex filler spanning the strip removes the entire caption from the region and
leaves a bar that cannot move or double-click-maximize its window, while the
few surviving pixels above and below it still pass a naive pointer test.
AppKit converts Core's top-left geometry into content coordinates. Resize and
tab activation retain Core's latest dimensions and hide all inactive Role,
Website content, and toolbar surfaces. Native window resize preserves normalized
slot dimensions and never starts divider ratio feedback. Enlarging one Workspace
cell is a Core topology intent, not a saved layout: the other cells shrink to a
strip and stay live, and the same action restores every rectangle. A divider ending at a
resizable window edge yields the native 4 DIP border to window resizing. The first exact Core host
ownership/generation/topology projection admits both layout and window-state
events, without waiting for any surface attachment or network completion. Before
admission only the latest layout and each window-state event kind are retained;
a microtask forwards them through the existing ordered event lane after local
ownership application. Late surface completion first receives current bounds and
visibility and cannot restore launch-time geometry, presentation, or selection.
AppKit ownership projections also refresh the local normalized slot specification;
confirmed full projections refresh its appearance before resolving loading
placeholders. This prevents startup settings from covering newly widened gaps.

Core also supplies divider-linked surface bounds and labels derived from accepted
normalized dimensions, formatted as `33.3% × 50%` (at most one decimal). AppKit
uses native, input-transparent labels; Windows uses an input-transparent local
child presentation window. Only affected slots show labels, centered 16 DIP below
their top edge. Pointer end/cancel, tab changes, host teardown, stream failure,
and supersede retire the presentation. Exact gesture and paint revisions prevent
late events from reviving it. These changes do not alter portable or SQLite schemas.

The active runtime contract is version 48. Version 23 remains the first
Chromium data/effect compatibility boundary; v22/v23 stored data, migration phase
names and updater runtime-family labels are not rewritten by the policy update.
Version 25 adds the production-publisher CRX3 verification requirement for new
Chrome Web Store extension prepares; already-installed extension directories are
not reverified or migrated.
Version 26 changes only Workspace Website window-open disposition: `default`,
`foreground-tab`, and `background-tab` are denied as new native contents and
navigate the owning Website slot, while `new-window` remains eligible for the
controlled popup lifecycle. Role popup behavior remains unchanged.
Version 27 admits a bounded, structurally validated POST envelope for that
controlled popup lifecycle. Core validates and echoes the `hasPostBody` policy
bit under the exact parent fence; Electron retains the body only in memory,
loads it with its original form content type and multipart boundary in the exact
parent Session, then clears its private raw-data copy. Body bytes and upload
paths never enter Core, logs, SQLite, portable data, or diagnostics.
Version 28 changes only the retained macOS controlled-popup presentation. An
exact single `popup` projection uses AppKit single-page chrome: the window title
and traffic lights remain native, while the tab strip, tab menu, tab dragging,
tab close control, and launcher button are absent. Windows retains its existing
single-page native popup presentation.
Version 29 makes Workspace appearance changes an exact EventBound runtime
projection. Windows receives the current appearance with every Core-owned
Workspace projection. macOS captures one adapter-sequenced AppKit host
observation and carries its exact content bounds through Core layout, native
divider validation, application, and receipt readback without a second geometry
sample. Persisted data and portable schema remain unchanged.
Version 30 promotes the bounded in-process CDP Input transport used by managed
Role surfaces on both Chromium hosts. Version 31 changes controlled popup host
ownership only: Electron creates the original `BrowserWindow` and WebContents
after a synchronous `allow`, Rion observes it through `did-create-window`, and
Core receipts identify `electronBrowserWindow`. The popup may retain a connected
opener; it never carries an AppKit popup identity. SQLite and portable schema
remain unchanged. Version 32 binds native physical-input provenance to trusted
DOM receipts. Version 33 changes managed keyboard shortcuts to press/hold
activation with keyDown/keyUp-only replacement ordering. Version 34 prevents
synthetic macro keyboard effects and held-key reassertions from inheriting
non-Core physical modifiers, while retaining physical flags for managed
shortcut replacement keys and macro clicks. Versions 32–34 do not change
SQLite, portable data, or the public bridge shape. Version 35 terminalizes an
indeterminate native macro run without preserving automatic restart intent,
performs exact same-document key/button neutralization through a Core-issued
cleanup action, and lets an already-running Macro's managed shortcut stop it
before replacement input is attempted. It also retains bounded abnormal-input
timelines and proof-drift field names in diagnostics. Version 35 does not change
SQLite, portable data, or the public bridge shape.
Version 42 supersedes v34's modifier isolation. Both fixed-target Canvas output
and trusted CDP keyboard output, including held-key reassertions, inherit the
current physical modifier snapshot in addition to Core-owned modifiers. Expected
trusted receipts use the same flags as submission. Physical provenance
reconciliation, cleanup, Core ownership and document/host fences remain intact;
SQLite, portable data and public bridge shapes are unchanged.
Version 48 changes saved-window display recovery only. A modern display
fingerprint still uses its exact current display when available. If that exact
identity is unavailable or changed, restore deterministically selects the one
OS-authoritative primary display and clamps the saved normal bounds to its
current work area. Legacy `Monitor #<number>` and pre-fingerprint records retain
their unique-evidence requirement and never select an arbitrary display. The
frozen topology revision and native placement receipt remain the terminal
authority; SQLite and public bridge shapes are unchanged.

Windows native placement validates its source fence, commits the mutation and
captures its logical window snapshot under the same Core authority barrier.
SQLite persists that captured revision after the barrier is released. A later
Role-ready or other runtime revision cannot make this accepted snapshot fail
merely because a second read would be newer. Persistence retains its generation
and revision fence, so an already persisted newer snapshot supersedes the older
write. Native projection and SQLite work never run under the authority barrier.

Workspace Website `lastUrl` updates remain live RuntimeKernel metadata but do
not advance the window topology revision, so ordinary browsing cannot stale the
exact parent fence used by a later controlled popup.
The global-Web policy explicitly enables DRM for HTTPS requesting and embedding
origins, including controlled popups. Request/check handlers share the same
origin decision and retain Chromium encrypted-media Permissions Policy. Missing,
opaque or non-HTTPS origins are denied, including null-WebContents callbacks
without complete native origin metadata. Roles and local shell sessions retain
the default deny policy. Journal policy version 2 records bounded DRM decisions
with origins and reasons, never license payloads or credentials. This permission
exception does not claim a CDM is installed or that a streaming service accepts
this runtime; permissions capability remains degraded.

Capability registration describes evidence, not Electron API availability.
Navigation, persistent sessions, audio mute, macOS and Windows
trusted/background input, dialogs, certificate handling, custom fonts, file
upload, and controlled popups are `supported` only where the
adapter has an authoritative event or exact readback. Custom-font payloads are
loaded from Core in the sandboxed role preload, validated against the same
catalog/asset bounds, and copied through a one-shot main-world data slot. The
page receives no invoke, Node, or Electron capability. Initial installation is
part of the surface effect; later settings and font install/remove mutations use
a per-role FIFO with exact role generation, frame token, payload revision,
application identity, and terminal DOM/Canvas receipt. Navigation and AppKit
surface retirement supersede the exact pending application. The mechanism is
identical on Windows and within the retained macOS AppKit host boundary. A
cached face decode, load, or document-registration failure is counted in the
receipt and terminalizes the application as failed instead of reporting partial
success.

Installed Georgia and the recognized common serif families retain an explicit
`serif` fallback in settings previews, live DOM styles and Canvas overrides.
Georgia has no CJK glyphs: selecting it must not force missing characters into
the shell's `system-ui` fallback. The preload derives bounded presentation
fallbacks from the Core-owned selection; stored preferences and font assets stay
unchanged. Explicit slot families precede the generic fallback, and unknown
families retain the existing behavior. Native tests compare CJK raster output
with named-serif references; exact fallback faces remain platform-dependent.
Unicode-scoped named faces precede unrestricted generic families, so a default
numeric `system-ui` selection cannot mask the selected CJK or Latin face.
Generics remain fallback families, not unicode-scoped local font aliases.
Settings previews also preserve unquoted CSS generic families such as
`ui-monospace`, matching their live-page meaning instead of looking up a font
whose literal name is the generic keyword.

Frame evaluation and permissions remain `degraded`: evaluation is restricted
to the bounded isolated-world/main-frame paths used by the product, while
permissions deliberately implement a strict deny subset. Role downloads remain
`disabled`. Controlled popup support is bound to the paired visible Chromium
desktop journeys and a bounded read-only journal copied only from exact Core
lifecycle receipts. The journal retains popup/open-operation identity, the
complete parent window/tab/surface/AppKit generation fence, and operation plus
lifecycle terminality; transport cancellation is corroboration, not lifecycle
authority. Windows
foreground trusted input is `supported`: Core first requests Focus, Electron
focuses the exact visible Role host, and Win32 ABI v4 must prove that host's
parent HWND equals `GetForegroundWindow()` before Focus can acknowledge and
again before every native submission. The isolated preload must then report the
exact trusted DOM sequence. Windows `backgroundInput` is a distinct supported
path: Core admits only the exact bound hidden Role and owner generation without
selecting, showing, focusing, or invoking an activation API; the same ABI must
prove its runtime parent remains foreground and visible while the target surface
remains hidden and unfocused. The isolated preload must return a trusted DOM
receipt, and held-key continuity may reassert only the same owner after the
revision-fenced hidden presentation event. Any topology, visibility, parent,
generation, or acknowledgement mismatch terminalizes without native submission
or recovery.

The paired `CHROMIUM-*-WORKSPACE-WEB-SECURITY-POLICY-027` journeys make the
permission/download policy executable without changing those capability
values. A visible remote-page click requests geolocation, and the read-only
journal for that exact persistent global-Web `Session` must record the canonical
origin, `geolocation`, and the submitted `callback=false` decision. A second
visible click makes the page start an attachment after that click's activation
expired; the same Session journal must record its
exact URL and `will-download` event after `preventDefault()` with
`defaultPrevented=true`. The held fixture transport must then observe its own
connection cancellation as external corroboration, never as the policy's sole
truth source. A direct click on another attachment must record
`defaultPrevented=false` and leave the exact bytes in the phase artifact. The
decisions are synchronous event evidence; no timer, scan, or
download-file absence is accepted as success. The macOS half runs inside the
retained AppKit host and does not replace its native window or tab chrome. This
policy gate is independent from file-upload parity.

The paired `CHROMIUM-*-WORKSPACE-WEB-FILE-UPLOAD-028` journeys establish that
file-upload parity independently. WebDriver clicks the actual visible remote
`input[type=file]` while an OS-native helper waits concurrently for exactly one
chooser owned by the Electron app PID. macOS must find the retained AppKit
`AXDialog`/`AXSheet`, enter the exact isolated phase fixture through its Go sheet,
and press the native Open/Choose action. Windows must find one top-level
`#32770` dialog for that same exact PID, set only AutomationId `1148`, and invoke
only AutomationId `1`; it never widens ownership to an arbitrary child process.
The remote page reads the selected `File`, then reports its filename, byte count,
and Web Crypto SHA-256. Detached phase evidence must match those values to the
bounded artifact at the exact phase path. The chooser deadline is an external
liveness failure only: elapsed time cannot become success. On macOS this flow
remains inside the retained AppKit host and does not replace native window/tab
chrome. Only this paired visible/native evidence permits both Chromium targets
to register `fileUpload=supported`.

The controlled popup contract starts in the exact opener WebContents
`setWindowOpenHandler`. Role and Workspace Website owners synchronously validate
the HTTP(S) URL, disposition, bounded opaque features, frame name, capacity,
Session, and native parent fence. An accepted request returns Electron `allow`,
`outlivesOpener: false`, and security-first BrowserWindow overrides. It never
supplies `createWindow`. Workspace Website tab dispositions continue through
their ordered same-surface navigation lane; only explicit `new-window` enters
popup admission.

Electron creates the original hidden, focus-disabled, non-modal BrowserWindow
and starts the site's original request. Rion observes that same window through
`did-create-window`; it never calls `stop()`, replays `loadURL()`, copies POST
bytes, creates a replacement WebContents, or attaches an extra WebContentsView.
Consequently Chromium retains its native WindowProxy, named-target, opener,
POST/referrer, redirect, cookie, LocalStorage, storage-event, postMessage, and
`window.close()` behavior. The popup shares the exact Role or global-Web Session.
Ordinary names such as `thirdLoginWindow` are accepted; `_blank` remains valid,
while other underscore-prefixed names, control characters, external schemes,
and oversized names/features fail synchronously. Presentation features are
parsed by Electron, while Rion's override fixes sandbox, context isolation, no
Node/preload/webview, web security, standard frame, exact parent, and hidden
initial presentation.

After creation Rion verifies the exact Session, native parent, and Electron
opener. A real opener records `connectedOpener`; `noopener`/`noreferrer` records
`isolatedNoopener`. Core alone allocates popup/open-operation identity and owns
lifecycle revision and terminal receipts. The network request may progress while
hidden, but the BrowserWindow cannot show or focus until Core admission, Core
bounds/zoom readback, and an `electronBrowserWindow` native-ready receipt all
succeed. Early load, close, crash, parent retirement, cancellation, or shutdown
is retained in event order and terminalizes the same lifecycle. Nested popups
are denied. Canonical main-frame commits update the non-page-controlled
`Rion Popup — <hostname>` native title; page titles and scripted move/resize are
blocked. No popup registers macro shortcut ownership, attaches a CDP debugger,
or joins the AppKit tab host. macOS retains AppKit identity only on the parent
Game Window fence. The paired `CHROMIUM-*-POPUP-012` journeys validate the same
native OAuth topology on both platforms; Windows remains an independent CI gate.

The product must not expose a remote-debugging port, attach a public Chrome
DevTools Protocol client, launch an external Chrome profile, rewrite content
through a CDN, or use a live browser profile as a runtime fallback. Chromium
command-line switches require a named contract capability, cross-platform
evidence, and a focused regression test.

### Trusted macro input restoration and production CDP transport

The Electron macro lane preserves the Rust `EmbeddedInputRuntime` as its only
key-ownership state machine. Key requests are prepared by Core, each returned
effect independently completes native submission and a post-propagation trusted
DOM receipt, and only then may the next effect run or the Core transition commit.
This restores exact modifier-side ordering, multi-owner reference counts,
tap-while-held repeat, managed-shortcut physical/synthetic ownership, held-key
reassertion, rollback, and Role retirement cleanup without changing the public
preload bridge or persisted macro schema. A confirmed prefix is compensated in
reverse order before Core rollback; missing receipts or uncertain compensation
quarantine the exact Role and never select another transport.

Production uses one shared in-process CDP Input transport on macOS and Windows.
The retained AppKit and Windows View owners still prove exact host, surface,
generation, foreground, visibility, and focus invariants, but they no longer
submit key or mouse events. The transport exposes no renderer/preload entry
point, never adds
`--remote-debugging-port` or `--remote-debugging-pipe`, and accepts only the
closed method union `Input.dispatchKeyEvent` and `Input.dispatchMouseEvent`.
`Runtime`, `Network`, `Storage`, `Target`, arbitrary method strings, external
clients, and reconnect-after-abnormal-detach are absent. One session is bound to
one admitted Role, WebContents, surface generation, document instance, and
preload frame token. Navigation, close, crash, or debugger detach is an exact
terminal event for pending work. Command acceptance is submission evidence only;
trusted DOM receipt remains the success authority. See Electron's
[`webContents.debugger`](https://github.com/electron/electron/blob/v43.7.0/docs/api/debugger.md)
and the Chromium [`Input` domain](https://chromedevtools.github.io/devtools-protocol/tot/Input/).

The transport uses an explicit cross-platform descriptor catalog for all
creatable letters, digits, punctuation, navigation keys, F1-F24, and
all eight modifier sides. Key commands set the event type, DOM `code`/`key`,
location, platform virtual-key values, active modifier mask, and repeat bit.
Mouse commands use main-frame CSS viewport coordinates and explicit button,
buttons, click count, and modifiers. Unknown keys fail closed instead of falling
through to another code.

The retained native A/B probes establish the former exact AppKit delivery for
right Control, left Shift, repeat, reverse modifier release, left/middle/right
mouse semantics, CSS coordinates at 100%, 125%, and 200% zoom, and unchanged
background focus/responders. The in-process CDP probe establishes trusted exact
right-side modifier and F21-F24 DOM identity, matching middle/right Chromium
mouse sequences, and unchanged background/hidden-window focus. It also records
that Electron's generic `sendInputEvent` reference cannot express a right-Control
DOM code on this macOS Chromium build; removing that limitation is part of the
evidence supporting the production promotion. F21-F24 are therefore
creatable on both platforms. The A/B helpers remain validation-only and are not
reachable from production bootstrap. CDP rejection, detach, navigation,
replacement, crash, or close never retries through AppKit or
`webContents.sendInputEvent`; uncertain submission quarantines the exact Role
through the normal trusted-input recovery contract.

Startup rejects both incoming `remote-debugging-port` and
`remote-debugging-pipe` transports before helper or ready-phase work. The sole
exception is the isolated desktop-E2E envelope, which must carry the exact
target, 256-bit session token, artifact and user-data paths, and either the
dedicated non-packaged E2E entry authorization. Packaged production builds
always reject both transports, including when caller-controlled E2E-looking
environment variables are present.
Supplying only environment flags or only a Chromium switch never grants the
capability, and simultaneous debug transports are always rejected.

## Role session layout

Each managed role has one persistent Chromium session created with
`session.fromPath` at the absolute, Rust-resolved path
`roles/<role-id>/browser/chromium`. The role ID, store path, generation, and
lifecycle revision originate in Rust. Electron may retain the `Session` handle,
but it cannot invent role identity or select another store.

All tabs for a role share exactly that role session. Different roles never
share a persistent partition, cache, cookies, storage, permissions, downloads,
service workers, or authentication state. Incognito or temporary sessions must
be represented by an explicit Rust-owned lifecycle and must not silently replace
a managed role store.

Workspace Web surfaces are intentionally different. Every synthetic Web surface
uses one Rust-resolved `web-profiles/global-web/chromium` session, shared only
with other workspace Web surfaces and isolated from every managed role. Core
identifies those surfaces and the canonical profile path; Electron must not
derive the path from a synthetic `web-*` ID or call the managed-role path API for
it. A dedicated shared-session registry retains one native `Session` while
tracking every exact surface and popup lease. Clearing the shared profile is
admitted only when that registry has no live or releasing lease, then awaits the
same Chromium storage-clear, cookie flush, and empty readback evidence used by
managed stores. A web-only workspace is a real native-content launch and cannot
be treated as an empty managed-role launch.

The shared Web session is not an automation target. Its synthetic IDs never
enter managed role ownership, macro input, role migration, or role status. Tab
visibility, layout, audio, navigation chrome, contained fullscreen, popup
lifecycle, and teardown still remain part of the exact tab/window effect and
must be represented in the native projection.

Each visible Workspace Web slot is one paired native presentation rather than a
single renderer document. Its remote HTTP(S) content surface uses the persistent
global-Web session above. Its bundled navigation-chrome surface loads only the
local `runtime-web-chrome-electron.html` document in a dedicated, sandboxed,
in-memory Rion-owned shell session whose native `storagePath` readback is `null`.
Neither surface may enter a managed Role session, and a caller-provided session
label is never accepted as storage-identity evidence. Exact sender fencing,
canonical action/state parsing, and native visibility plus bounds readback apply
to both halves; a mismatch compensates or quarantines the pair instead of
publishing remembered state.

Mixed Workspace layout remains Core-owned. The macOS projection installs an
`NSAccessibilitySplitterRole` `NSView` in the retained AppKit content host and
lets pointer input fall through everywhere except the exact projected divider
hit rectangle. Windows projects the same divider into its bundled sandboxed
host. Both native pointer streams carry one host/attempt/window-generation
ownership fence and strictly monotonic gesture sequence into the Rust browser
action lane; only Core-accepted moves alter projected bounds, and only the exact
terminal end attempts durability. A saved Game Window returns an
`applied`/durable receipt. A transient window keeps the Core-accepted layout for
its live session and returns the exact expected
`degraded`/non-durable/`WORKSPACE_DIVIDER_WINDOW_NOT_SAVED` receipt; the native
consumer accepts that tuple without creating a saved window or surfacing a
shell error. Other persistence failures remain errors. The paired
`CHROMIUM-MACOS-APPKIT-WORKSPACE-WEB-SLOT-016` and
`CHROMIUM-WINDOWS-WORKSPACE-WEB-SLOT-016` journeys use the same visible creation,
setting-free Rion Website selection, visible address navigation, and launch
spec while producing independent native pointer, per-slot continuation, and
restart verdicts. Workspace contained fullscreen remains a separate
journey and is not inferred from this layout evidence.

Workspace appearance refresh uses the same Core-owned projection lane. A real
change to the normalized Workspace settings supersedes older geometry, keeps the
window topology revision unchanged, and completes only after the current native
surface and divider bounds have been applied. Equal settings and non-Workspace
patches do not trigger a layout projection. On failure, Core restores the last
confirmed setting and the native transaction compensates or quarantines its
window if compensation cannot be proven.

Contained fullscreen is a Chromium document event, not a logical-window state
transition. Unprivileged global-Web and controlled-popup contents set
`disableHtmlFullscreenWindowResize`; exact `enter-html-full-screen` and
`leave-html-full-screen` events project through their owning native lane. For a
main Workspace Web slot, only the paired local Rion chrome hides and the remote
content expands to the already-authoritative slot. Website exit, Escape,
navigation, retirement, and shutdown restore or terminalize that transient
projection without changing Core topology. A controlled popup keeps its exact
Electron BrowserWindow envelope throughout; it is not an AppKit tab projection.
Any bounds, visibility, presentation, or host identity mismatch fails closed.
Renderer HTML never replaces retained AppKit parent window/tab chrome. The
paired `CHROMIUM-*-WORKSPACE-WEB-FULLSCREEN-017` journeys exercise visible main
and popup controls on macOS and Windows, including restart.

Chromium contract v39 makes initial Workspace loading and explicit retry slot-local.
Core owns runtime-only `WorkspaceSlotLoadRecord` receipts, validating window,
tab attempt, stable slot, role owner, native surface generation, and receipt
revision. `EmbeddedLoadWorkspaceSlots` admits Role and Website navigation in one
event-bound batch; exact per-slot completions reveal healthy content before its
siblings finish. Failure retains healthy surfaces. `WorkspaceSlotRetry` advances
only the failed slot's load identity and is admitted only after exact native
retirement is acknowledged. AppKit renders native per-slot status views; Windows
uses the bounded local host renderer. Both use Core-resolved layout bounds and
return user retry through the typed native command lane. Ordinary page navigation
does not add a loading overlay. No polling, automatic retry, or elapsed-time
success is introduced. The paired `WORKSPACES-RECOVERY-026` journeys cover gated
initial loading, a healthy sibling's visible interaction, and visible local retry.

The remaining Workspace cutover journeys keep the same physical-host boundary.
`CHROMIUM-*-WORKSPACE-WEB-ONLY-024` proves an empty-Role Web topology, isolated
persistent remote content and memory-only local chrome Sessions, event-bound
ready/degraded projection, native close/reopen, and restart. The paired
`WORKSPACE-SHARED-ROLE-025` journey attaches a sandboxed local blocked-slot
placeholder only inside the retained AppKit content host or Windows bundled
host; its visible claim becomes a Core terminal owner-generation transfer before
the old/new host projections reverse. `WORKSPACES-RECOVERY-026` reports an
active main-frame failure with exact Role owner fences. Core degrades only that
Role, leaves its healthy sibling ready, performs no automatic surface recovery,
and requires visible stop/relaunch or visible cancellation of a gated relaunch.
None of these local surfaces replaces AppKit Game Window or tab chrome.

## Complete session migration

Complete migration still requires exact record verification. On 2026-09-10 the
owner authorized partial or empty continuation under the existing role ID after
the first upgrade attempt. Session usability is separate from migration success;
see [first-upgrade continuation](validation/session-recovery.md). Elapsed time,
application restart, or an unreadable source never counts as transferred data.

Schema creation is not migration evidence. Upgrading the state database creates
no role journal rows. A retained role with a missing or failed journal runs the
one-time upgrade before normal launch. Rust records each data category and binds
a new session within the same role tree; legacy stores and the original journal
remain preserved. Preflight requires either this independent usability evidence
or the complete-migration evidence. A role genuinely created under
the v23 contract is the narrow exception: Core first creates its exact empty,
identity-fenced managed store and then commits the role plus an explicit-reset
`v23-ready` receipt in one SQLite transaction. Portable or profile-imported role
records do not use that initialization path and cannot inherit its receipt.
Portable snapshot replacement preserves the destination-owned migration row
only for a Role already retained by the destination state; a newly introduced
Role receives no migration evidence, and removing a Role removes its journal.

For ordinary first launch, a committed authenticated RSP2 vault remains the
highest-priority source. If it is absent, the production fallback is deterministic:
macOS reads only `com.rionstudio.launcher/WebsiteDataStore/<role-store-uuid>`
from the v8.4.2 application identity, while Windows reads only that role's legacy
WebView2 directory. Historical `.launcher.dev`, `rion-tauri`, unrelated stores
and modification times are never automatic authority. The fallback takes a
protected, read-only snapshot of only the Cookie and LocalStorage files,
including SQLite WAL companions, and rechecks the held source identity and
digest after parsing.

Fallback LocalStorage is all-or-explicitly-partial per recognizable origin and
preserves UTF-16 code units. It becomes transferred only after an independent
fresh Chromium process reads back every item. Raw Cookies are always reported
partial: Rust parses/decrypts records independently, skips expired, duplicate,
corrupt, partitioned, app-bound or semantically unknown rows with stable reason
codes, and Electron binds the exact Chromium-accepted normalized subset for the
fresh-process persistence check. A complete Cookie failure may retry once in a
new clean target with the verified LocalStorage-only inventory. IndexedDB,
Service Worker and caches are not migrated.

The last stable Tauri release is the source-authoritative bridge release. After
it registers the exact v22 System WebView adapter, Core opens one immediate
SQLite transaction and walks every retained role in stable ordinal order. A
matching `v22-ready` journal is replayed byte-for-byte. A missing journal is
created, while an unlaunched journal from any later migration phase is rearmed as
a fresh `v22-ready` transfer with an advanced source epoch and no reusable target
evidence. This makes a subsequent return to v23 migrate the newly authoritative
System WebView state instead of silently accepting an older Chromium snapshot.
Any platform/engine mismatch or already-armed Chromium launch fence aborts and
rolls back the whole batch. Only after that durable commit does the native macOS
or Windows exporter resume. The bridge release is therefore a production
prerequisite for ordinary retained roles, while v23 still fails closed for a
database that never acquired this source-owned evidence.

The empty-store receipt is bound to the role, platform, source/target engines,
zero source/target revisions, transfer ID, transition ID, and a strict private
filesystem marker. A missing, replaced, symlinked, or identity-mismatched marker
fails closed before Core emits any Chromium launch effect. The marker contains no
cookies, LocalStorage, origins, or renderer-visible payload.

New-role initialization atomically reserves a previously absent UUID directory,
protects it, and creates its empty stores and durable marker in place. Windows
directory or descendant readers can prevent renaming, so this path does not
rename the role tree. Exact-tree verification precedes the SQLite role commit,
which publishes the role and ready journal together. Existing destinations are
never replaced or cleaned up by failed reservation. An incomplete tree without
matching evidence remains unlaunchable and is conservatively retained; only
exact verified evidence authorizes rollback cleanup. Initialization never
retries an unknown filesystem outcome toward success.

The migration state machine is Rust-owned and revision-fenced:

1. `v22-ready`: the System WebView store remains authoritative.
2. `exported`: an encrypted journal contains a complete source inventory,
   canonical records, source digests, role ID, platform, and source revision.
3. `importing`: Electron applies records only to the target role session.
4. `verifying`: the target is read back and compared with the canonical journal.
5. `v23-ready`: all required records match and the committed receipt is durable.
6. `failed` or `indeterminate`: full migration remains unverified and the source
   and journal remain intact. The one-time continuation may admit Chromium with
   independently verified data or an empty session; it does not rewrite this
   historical migration outcome or reintroduce the retired v22 runtime.

Electron main is part of the trusted native evidence-producing boundary for
Chromium operations, because only it can own a `Session`, launch the fixed-mode
helpers, and observe their native acknowledgements. It is not a second journal
authority. The v23 Node-API transition accepts only the current role/transfer
identity, CAS revision, requested target edge, terminal classification, and
native receipt. Rust copies the source hashes, inventory counts, target
revision, reset evidence, and other protected fields from the durable record;
the generic target CAS, source-vault writer, and `firstVerifiedLaunchAt`
mutation are not exported by the Chromium target addon.
Consequently renderer or preload input cannot manufacture a successful edge,
and an accidental Electron-main call cannot rewrite the source inventory or
open an unrelated state-machine transition. This boundary does not claim to be
cryptographically secure against a malicious main process; such a process is
already inside the native Chromium trust boundary.

The inventory includes every cookie available to the native store, including
HTTP-only and secure attributes, and every identifiable origin's LocalStorage
keys and values. Origin scope, cookie domain/path, expiry, same-site policy,
security flags, and value bytes are preserved. Platform adapters must report
unsupported or unreadable data as a classified non-success terminal outcome.

The supported macOS WKWebsiteDataStore surface cannot produce the complete,
stable cookie and origin inventory required by this contract. The v22 macOS
export adapter therefore terminates as unsupported and never promotes partial
data. A user can still choose the existing visible **Clear saved data** action:
under contract v23, Core accepts that destructive consent only after Chromium
returns the exact storage-clear, cookie-flush, and empty-readback receipt, then
commits the role mutation, operation journal, and `explicitReset` migration
receipt in one SQLite transaction. A missing, malformed, stale, or mismatched
receipt restores the quarantined source and leaves migration non-success. The
contract v22 clear path does not create or rewrite v23 migration evidence.

The v23 explicit-reset receipt includes fresh-process evidence. Electron main
first holds an exact role/effect/operation/path reservation without materializing
that profile as a main-process `Session`. One fixed-mode child then reopens only
that Rust-resolved path, awaits the all-store `session.clearStorageData()` Promise,
with no options so Chromium also clears storage types introduced after this
contract, awaits `cookies.flushStore()`, requires `cookies.get({})` to be empty,
drains the Session, and exits. The native launcher must observe the exact child clean exit
and inherited-pipe EOF. Main then reopens the same exact Session identity, repeats
the all-store clear, cookie flush, and empty readback, and drains its lease. This
second native fence clears any in-process Chromium Session retained after earlier
Role use. Both fences must terminalize before main may return the existing
`electron-clear-storage-data-promise-and-cookie-readback` receipt to Core. That
stable receipt label therefore denotes the complete child-plus-main sequence.
Its retained `clearedStorages` array is a Core
receipt compatibility vector, never the selector or an exhaustive limit for the
underlying no-options clear. Electron exposes no trustworthy enumeration of
all unknown LocalStorage origins; the LocalStorage authority is Chromium's
whole-store clear acknowledgements, not a fabricated origin readback, a timer,
or `flushStorageData()`. A malformed child response, path/effect/operation
mismatch, unknown exit, nonempty cookie readback, or either lease-release
ambiguity remains failed or indeterminate and cannot commit `explicitReset`.

The packaged executable resolves its embedded application without another
argument. An unpackaged development or desktop-E2E launch additionally passes
only the absolute, existing bundled application entry to the native launcher so
the Electron executable re-enters Rion's fixed helper mode instead of Electron's
default application. Role identity, profile paths, effect/operation identity,
and payload bytes remain confined to the inherited pipes.

The helper-backed role clear is `DeadlineBound`. On timeout, Core retires the
pending acknowledgement and publishes the exact effect and operation IDs
through the critical cancellation stream; every later helper result is
classified `late` and cannot commit the reset. Core deliberately retains the
quarantined source, recovery journal, and active role lease instead of restoring
the directory while the child or Chromium Session may still own its path.
Electron forwards the abort to the native launcher, and clean shutdown's
`cancel_all_and_wait` fence terminates and reaps that child, drains stdout to
EOF, and releases the role-path reservation. The next process start restores
the quarantined source from the durable journal. If Windows rejected the
quarantine rename because the source was locked, restart treats the durable
`deferred` phase as an aborted prepare: it may delete only the journal, and only
after proving that the original role directory still exists and no quarantine
exists. It never deletes that source, completes the clear, or commits v23
`explicitReset`; any other disk topology remains journaled and fails closed.
An explicit helper failure
received before the deadline has already crossed the native cleanup fence and
may use the ordinary in-process rollback path.

Export runs only after role surfaces are closed and the authoritative native
store reports a stable snapshot. The encrypted journal is written atomically
under the managed session-transfer directory and contains no plaintext secrets.
Before the source-owned `v22-ready -> exported` CAS can commit, AppCore holds
the vault lock, decrypts and authenticates that exact pending vault, and matches
its role, transfer, hashes, and every inventory count against the transition.
An exact replay authenticates the already committed vault again. A caller-only
hash or an absent, replaced, or mismatched vault therefore cannot create
`exported` evidence.
Import is idempotent by transfer ID and target revision. Verification reads the
Chromium session back after storage flush, compares the full canonical set, and
commits only when no required record is missing, changed, or extra because of
the transfer. A crash at any point resumes from the durable state without
guessing completion.

On every v23 process start, the production Node addon checks the caller's
platform against its compile target and requires the exact v23 runtime contract
before AppCore opens the data directory or creates a backup. The retained-v22
factory is compiled only into the desktop-E2E addon and is rejected by the
production-addon surface gate. Electron then lists the durable Rust journals before it
registers the Chromium runtime or subscribes to Core effects. An exact
`exported` revision enters `importing` only through a private Rust admission
that atomically preserves the source digests and counts, allocates target
revision `1`, and supports exact replay after an unknown acknowledgement.
Admission JSON is limited to `roleId`, `transferId`, and
`expectedJournalRevision`; it cannot provide `platform` or
`runtimeContractVersion`. Core injects both values from the immutable `AppCore`
context and checks the v23 contract gate plus journal platform inside the same
immediate SQLite transaction that admits the import. Exact `importing` and
`verifying` revisions then resume through exclusive fresh-process migration
registries bound to the same Rust-resolved role path later used by live Chromium
surfaces. Those helper registries terminate before the live registry can open
the path. Runtime registration completes before a local effect consumer is
attached and the one raw Core event bridge starts; raw subscription never
precedes journal admission or drops an effect into an empty local listener set.
A startup scan validates the physical platform of every eligible journal before
starting any role lane and joins all lanes already started before propagating a
fatal rejection. A structured Rust admission or transition rejection is fatal;
only a transport failure or malformed/missing acknowledgement remains
indeterminate for exact replay.
A temporary main-process `before-quit` fence is installed before this scan and
hands authority to the normal lifecycle listener only after runtime startup has
finished. Its `AbortSignal` reaches every fresh migration helper through the
private Node boundary. Cancellation therefore kills the exact child and still
waits for child exit plus inherited-pipe EOF; cookie-only work instead finishes
its current Chromium acknowledgement and exact Session release before startup
observes cancellation. The scan joins every admitted lane and cannot transition
an aborted result to `verifying` or `v23-ready`.
A pending quit is checked again immediately before lifecycle handoff. The
normal listener is installed synchronously before the startup fence is removed;
if the earlier fence already observed quit, startup enters the ordered runtime
drain instead of consuming that request or creating the main window.
A pending, failed, malformed, or indeterminate resume remains non-success;
starting the shell or registering the adapter does not promote that role.

Electron 44 provides promise-backed cookie mutation, readback, and cookie-store
flush, so a cookie-only inventory can obtain an exact in-process receipt. Its
DOM Storage flush API returns no promise, callback, or completion event. A live
LocalStorage readback therefore proves the logical values but not crash-durable
disk completion. LocalStorage-bearing inventories use a fixed-mode packaged
helper protocol over bounded anonymous stdin/stdout pipes. On the pinned Electron
43.4.1 Windows browser process, stdout has a mandatory single CRLF startup
preamble followed immediately by the canonical RCHRES01 frame; macOS has no
preamble. The launcher validates this exact platform envelope, not arbitrary
whitespace or a searched-for magic header. Bounds include the preamble, EOF and
clean exit remain mandatory, and exit evidence hashes every raw stdout byte,
including the preamble. Missing, repeated, foreign or trailing bytes fail closed.
This runtime transport envelope does not change the inner helper protocol.
The first helper
validates the canonical encrypted-vault envelope identity, journal revision,
Rust-owned role path, digests, and counts; it clears the destination, applies the
complete cookie and origin-scoped LocalStorage inventory, reads it back, drains
its exact `Session`, and exits. Only the native launcher-confirmed child exit
allows a second, distinct helper process to reopen the path and reproduce the
complete readback. Electron then records a bounded
`chromium-session-fresh:<sha256>` receipt derived from both clean-exit evidence
values and the exact migration identity before Core can enter `verifying` or
`v23-ready`.

A crash in `verifying` launches another read-only fresh verifier and requires it
to match the already committed receipt identity. Any apply, verify, revision
fence, or receipt failure invokes a separate clear helper followed by a fresh
rollback verifier for every migrated origin; failure to prove that empty state
terminalizes as indeterminate. A same-process delay, timeout, second view,
`flushStorageData()` call, or elapsed restart window is never durability
evidence.

Before Core publishes the first native Chromium effect for a role, it advances
that role's exact `v23-ready` journal with the durable
`firstVerifiedLaunchAt` admission fence. This ordering closes the crash window
in which a page could mutate Chromium storage before downgrade safety was
recorded. The fence is deliberately retained if native creation, navigation, or
readiness later fails: failure cannot prove that no durable page mutation
occurred. Stable v22 startup rejects the entire downgrade batch once any role
has this fence. A cross-shell rollback is therefore session-safe only before
any role's first v23 launch admission; an unlaunched v23 journal is rearmed to a
fresh v22 transfer as described above. This safety condition does not itself
promise that an updater backup is still available.

Source v22 data and the encrypted journal remain recoverable through this first
verified launch admission. Deletion requires a later retention policy or an
explicit user reset; successful import alone does not authorize destructive
cleanup.

## User-consented Chrome Profile import

Chrome Profile import is a bounded, one-time transfer into a managed Chromium
role; it is not the v22-to-v23 runtime migration and never makes the user's live
Chrome profile a runtime fallback. Core remains the transaction authority for
profile discovery, launch-origin filtering, unsupported-data counts, encrypted
staging, role creation/replacement, rollback, and commit.

Electron receives no staging path or plaintext through renderer IPC. A private
Node-API call first verifies the exact transaction, journal phase and revision,
role, launch origin, replacement policy, canonical destination, and staging
digest before releasing a bounded payload to a packaged helper. The helper
handoff uses a one-time native capability rather than argv, environment
variables, logs, or a TypeScript-decrypted file. A transaction-scoped exclusive
lease prevents live surfaces, browser-data maintenance, migration, or another
import from opening the destination session.

Import and durability verification run in separate clean Electron helper
processes. The first process applies cookies and origin-scoped LocalStorage,
flushes the store, records fenced backup/apply evidence, and exits cleanly. A
second fresh process reopens the exact destination path, reproduces the complete
canonical readback and authentication probe, records verification evidence, and
exits. Only then may Core atomically commit the role mutation and durable marker.
Same-process reopening, a second view, elapsed time, or a successful
`flushStorageData()` call is not LocalStorage durability proof. Crash recovery
re-enters from the durable Core phase; an unknown acknowledgement becomes
indeterminate and never success.

## Event topology and lifecycle

Focused Workspace Role zoom starts from the exact native Chromium content
responder. Electron captures its Role/tab/window, owner generation and surface
generation; Core checks current membership and revision, computes the slot
factor and commits `SetRoleZoom` only after the exact EventBound native
readback. The effect changes one Role's base factor composed with the existing
window multiplier. Sibling Roles, Web slots, other windows and launcher zoom
remain unchanged. Native write failure restores the old factor; an unverified
rollback or post-commit projection is indeterminate. A queued shortcut never
switches to a newly focused Role. Standalone Role tabs and window chrome retain
the existing window multiplier and its receipts. The existing slot persistence,
identity fences and terminal statuses are unchanged.

Initial Role and Website zoom is applied and read back at the first main-frame
navigation commit; Chromium ignores the write before that document exists.
Readiness preserves any newer zoom applied while the document is loading.
Live launch targets retain authoritative native placement even outside a display
work area; only new and saved-window targets require work-area fitting.
A released failed Role placeholder clears retryable creation/crash evidence,
restarts its failed Core activation and remains retryable after another failure.
Session and capability failures continue to block admission.

A Windows zero-tab close requires an exact empty-host native retirement effect
before Core removes the logical window. Populated windows still retire through
their last tab. The visible X and native OS close events enter Core's close
lane; merely suppressing `close` or removing Core topology is never evidence
of native destruction.

Runtime work remains event-bound unless an external API is explicitly declared
deadline-bound. Window creation, view attachment, navigation, close, crash,
download, permission, macro input, and application shutdown terminalize from an
authoritative Electron or Rust event carrying the exact logical ID, generation,
operation ID, and revision. Presentation coalescing may delay layout but cannot
discover state or decide success.

Renderer readiness, application-window close, and runtime-surface teardown are
ordered. Once drain begins, new work is rejected, active operations receive a
terminal outcome, Chromium storage is flushed, Rust shuts down, and only then
does the process exit. Renderer disappearance never becomes proof that Core
shutdown completed.

The Windows native window/tab controls, controlled reload and divider callbacks
retain their accepted command Promises behind the native admission fence. Clean
exit waits for that exact cohort while Core effects remain available, before
disposing platform intake or the effect executor. A visible click returning or
a tab disappearing is not its command terminal. The drain preserves original
Core errors and never turns elapsed time into completion; macOS retains its
existing AppKit event-drain boundary.

Windows OS shutdown, restart, and sign-out enter through the main native
window's `query-session-end` event because Electron does not deliver the normal
application quit sequence for that boundary. The handler prevents immediate
termination, joins one replayable Core/runtime drain, and admits `app.quit()`
only after that exact event-bound result succeeds. Repeated native queries do
not start another drain. macOS does not register this Windows-only event and
continues through its ordinary application lifecycle plus retained AppKit host
teardown.

A fatal startup after lifecycle admission joins that same `prepareQuit()`
result instead of directly shutting the runtime and re-entering `before-quit`.
Failures before lifecycle construction drain the active Chromium runtime, or
Core when no runtime exists. Only a successful drain and final shell disposal
use clean quit; any unknown or failed terminal result exits nonzero and is never
recorded as a clean shutdown.

Core effect identities are retained in a bounded replay ledger for the live
adapter process. An exact duplicate re-sends the original terminal receipt and
never repeats native mutation; reusing an effect identity for different content
fails closed. Trusted input adds per-role input-epoch and surface-generation
fences. AppKit retains its native input receipt; Windows pairs exact Chromium
View ownership with a read-only native parent-foreground proof. An Electron
`WebContents.sendInputEvent` return alone is not a background-input authority
and cannot establish capability or action success.

On both platforms, input submission is only a `submitted` receipt. A sandboxed role
preload, unavailable to the page world, arms one exact main-frame observation
and reports the expected trusted DOM sequence. Main validates the sender
`WebContents`, main-frame object, opaque frame token, role and surface
generation, input epoch and sequence, event type, key/button, coordinates,
modifiers, and `isTrusted`. Key success requires its complete down/up sequence;
mouse success requires down/up/click. Navigation, frame replacement, surface
retirement, cancellation, or close terminalizes the event-bound observation.
None of these steps may make the AppKit host key window, change either first
responder, or focus the background Chromium document.

On Windows, each managed Role owns one exact `WebContentsView` in the existing
runtime parent, with a distinct Session and WebContents identity. Public View
membership, surface/native generations and binding revision fence attachment,
movement, observation and retirement. The adapter does not create a per-Role
child window or establish an HWND parent relationship. Electron `isFocused()`
is necessary but not sufficient: the read-only native parent probe must also
prove that the exact runtime parent is the live foreground owner.

Visible focus admission subscribes before activation and completes only from the
exact foreground parent and focused View observation. Input delivery mode follows
View visibility; it does not grant focus. A visible unfocused sibling or a hidden
View may receive Macro input while its visible, non-minimized parent is in the
background, provided the target remains unfocused and its focused-WebContents
identity is internally consistent. Hidden admission never selects, shows or
focuses the target or parent. Each submission preserves the exact foreground
identity, including when another application owns foreground. Before each input
event and after submission, the owner revalidates
parent identity, membership, visibility, focus, bounds and zoom. The consumer
requires the same admission observation and an ordered submission receipt plus
its private trusted DOM acknowledgement. Changed pre-submission ownership is
superseded; unknown post-submission outcomes remain indeterminate. Core deadlines
can fail admission but never establish success. Movement, retirement, quarantine,
hiding and disposal revoke pending visible focus admission. The old child-HWND
input implementation is retired; Chromium View ownership remains authoritative.

Fullscreen Game Window presentation uses the same Rust/Core-owned placement and
window-preference records on both targets. On macOS, the View-menu checkbox and
green fullscreen control remain real AppKit UI; Chromium Role surfaces only
follow the retained controller's revision-fenced content layout. On Windows,
fullscreen is selected through the native View menu and enters the same
event-bound Core command. Function keys F1–F24, including Ctrl chords, stay
available to game input and managed Macros: no F11 fullscreen interceptor or
accelerator is installed. Exact-surface before-input observation ignores menu
shortcuts only for function keys, preserving their trusted DOM key lifecycle
and restoring menu processing on the next non-function event. The frameless host loads a bundled, sandboxed local
tab/control document in the dedicated non-persistent `rion-runtime-shell`
session; exact sender URL, WebContents, generation, and projection revision are
required for reveal and minimize/maximize/close commands. Native enter/leave or
maximize/unmaximize events terminalize presentation, and a superseded Core
commit explicitly compensates the native host back to the latest Core state.
After exact native acknowledgement, Core persists the committed presentation
and its retained normal bounds for an existing saved Game Window before
reporting success. A persistence failure keeps the accepted live presentation
and reports a degraded outcome. Programmatic presentation advances the window
revision without consuming the native move/resize placement sequence, so the
next native placement event retains its independent ordering fence.
AppKit native placement events persist their exact accepted placement and
captured window snapshot through the same durable receipt boundary.
Empty saved-window registration retains consumed display descriptors without a
fingerprint when authoritative AppKit fitting persists a newer placement. The
same saved identity, admitted display, current Core/native generation and
revision, and empty tab cohort remain required; removing an existing fingerprint
or changing display identity still rejects registration.
Both platforms stage a saved maximized or fullscreen mode while the new host remains
hidden; Electron's native mode setters can otherwise reveal that provisional host. Native
readback continues to report the actual normal mode during hydration, while an
explicit pending marker retains the Core target under exact host, generation
and revision fences. An authorized reveal first shows the owned host inactive,
then awaits the requested native mode and layout acknowledgement before content
visibility or successful restore completion. For that pending initial background
maximize, the process/UI-thread-owned HWND uses native maximum placement under
a synchronous current-thread activation veto for that exact parent only. All
other windows and event codes pass through. The scope removes its veto before
returning, and its native receipt requires unchanged foreground/active/focus
identity, real maximum state and retained normal bounds. It never reclaims the
previous foreground window. Foreground initial presentation and ordinary user
maximize retain the existing Electron path. Initial background fullscreen uses
the exact owned Electron host without foreground focus repair and requires
unchanged native foreground/focus evidence. Its native event alone is not a
receipt: layout, actual requested mode and the Core/native identity fences must
all acknowledge the same operation. Visible, focused or stale hosts cannot use
the pending-mode exception during snapshot admission.
AppKit additionally captures the exact logical window, launch generation and native
generation in that pending snapshot. Its Core-authorized visible host applies the
initial mode through the existing native placement event and content-layout readback.
The event's synchronously captured fullscreen/zoomed/minimized flags must match
the requested mode and fresh native readback. An older normal callback delivered
after mode submission cannot acknowledge that transition or trigger its layout read.
That acknowledgement completes at the already-admitted Core revision; ordinary
programmatic presentation still waits for its own newer Core projection. Before
initial completion, normal-mode placement/layout observations cannot overwrite the
saved target. Close or a superseding Core fence rejects the pending operation.
Closing the window that owns the active fullscreen Space starts that Space's
departure, and macOS 27 refuses any other fullscreen entry until it ends. The
native host reports before teardown whether it owns that Space; a later staged or
programmatic entry then waits for `NSWorkspaceActiveSpaceDidChangeNotification`,
re-reads its fence and submits once. AppKit's failed-entry notification rejects a
submitted request with `ELECTRON_MACOS_APPKIT_FULLSCREEN_ENTRY_REJECTED` and
restores windowed chrome. It is never resubmitted. A rejected empty saved-window
Show closes its provisional host, so the row can be shown again.
An AppKit fullscreen Space can change the admitted monitor's usable work area
while preserving its physical identity. Empty registration retains strict
pre-submission topology checks. After the exact native fullscreen acknowledgement,
receipt validation accepts only that target work-area change at a newer display
revision, with the complete physical inventory, primary display and other work
areas unchanged. Each coherent read revalidates the original native host and
AppKit identity, the same Core generation and matching Core/native window revisions;
accepted display and window revisions cannot regress across awaits. Comparison
uses the newly accepted work area. A placement persisted before that Space event
may retain the original admitted work area; only those two exact areas compare
as equivalent under the same revalidated owner. Unknown saved areas still fail.
Saved normal bounds
and the submitted Core target remain intact. Windows, normal/maximized hosts and
physical display changes retain their existing rejection behavior.
AppKit chrome construction preserves the measured outer position and unobscured
content size. Initial attachment permits the OS to fit that native geometry;
fullscreen entry retains the actual windowed geometry before Rion changes chrome.
Initial fitting publishes through the first stable native placement/focus event.
For a staged fullscreen or maximized host, its acknowledged final mode carries
the fitted normal bounds; provisional normal observations remain suppressed.
The matching native exit rebuilds windowed chrome and restores that geometry
before publishing placement. A changed physical screen discards the old capture
and reports the actual OS-selected placement. Later titlebar refreshes preserve
the current measured geometry, so a user resize cannot be overwritten by the old
fullscreen capture.
Before entering fullscreen, the Windows host captures its normal restore bounds.
Fullscreen placement and snapshot readback retain that exact host-owned capture;
after exit, normal native geometry refreshes it. Electron's fullscreen frame
insets can otherwise change `getNormalBounds()` by a few pixels, causing saved
geometry to grow on every recreation. The paired `CHROMIUM-*-GAME-WINDOW-UI-016`
journeys require the requested native mode at every visible Show admission and
unchanged normal bounds across visible close/Show in both modes
and clean restart; platform-explicit factory tests cover staged fullscreen,
early native events, focus neutrality, cancellation and stale identity rejection.
The paired `CHROMIUM-*-FULLSCREEN-TOOLBAR-012` journeys preserve transition
history as read-only evidence while their preference, fullscreen, and pointer
actions remain visible UI.

Game-window tab parity is admitted through the platform's real native control
surface, never a debug command. The paired
`CHROMIUM-*-TABS-VISIBLE-ACTIVATION-019` and
`CHROMIUM-*-GAME-WINDOWS-TABS-020` journeys activate and focus three ready Role
tabs, close and visibly relaunch one dormant Role, close and reopen the dormant
window, and repeat admission after restart while read-only evidence verifies the
exact active, dormant, ordered, visible, and native-window-generation topology.
macOS performs those actions through the retained AppKit tab row and host;
Windows performs them through the bundled, sandboxed local Chromium control
document and its revision-fenced Core command lane.

The paired `CHROMIUM-*-RUNTIME-TAB-TOPOLOGY-009` replacements extend that same
journey without changing authority. A real CoreGraphics drag on the retained
AppKit radio tabs, or a real WebDriver pointer drag on Windows, reorders the
native strip. The visible AppKit NSMenu or bundled-host context menu moves a tab
to an existing live Game Window, detaches the selected tab to a newly
Core-provisioned window, and hides it; the visible Role Open button reveals the
same durable tab. Menu selection re-reads the exact source and target Core/native
window generations, topology revisions, tab order, parent native handle, and
AppKit identity before entering the single Core-owned action lane. Read-only
evidence proves the source selects its successor after detach and that the
distributed topology survives restart before visible consolidation. On Windows,
two differently sized hosts additionally prove each role controller fills its
current-root content bounds, and minimize plus visible restore preserves those
bounds without a renderer resize event.

The retained AppKit menu keeps native Reload, Move, Move New, Mute/Unmute, Hide,
and Stop labels; the bundled Windows host exposes the matching visible context
menu. Reload captures the visible menu's exact tab, window generation, topology
revision, and application lifecycle epoch. macOS may compare that capture with
current AppKit/Core ownership only to reject a stale selection; neither platform
re-reads or upgrades the submitted fence. Core derives the role owner, surface,
document, and input epochs after accepting that exact source, then its
EventBound prepare/commit effects submit one permanent-WebContents navigation.
Only matching document-start, page-finished, and input-resumed evidence can
produce the Applied `inputReady` terminal receipt. A later Stop, Move, or Close
may supersede a pending reload without waiting behind it. Direct
`WebContents.reload()` outside this controlled lane, elapsed time, or stable
Tauri v22 cannot establish reload success.

## Updater and release

The existing signed updater manifest, detached signature, SHA-256 verification,
rollback, recovery journal, and drain semantics remain mandatory. Electron's
built-in macOS auto-updater is not the authority because production macOS builds
remain ad-hoc signed. A Rust-owned helper verifies and stages the correct
Electron artifact before the same install transaction terminalizes.

Production macOS applications remain ad-hoc signed without notarization and
Windows installers remain Authenticode-unsigned. The existing release App,
updater trust, endpoint, identity, and seven public assets are reused. Repository
entry points and release workflows build Electron. Previously published v22 or
Electron artifacts may be consumed as upgrade sources; all new targets are
Electron. Runtime labels v22/v23 remain independent of application SemVer.

The retained GitHub latest-download endpoint needs its bounded release redirects;
see [the configuration delta](v22-configuration-delta.md). Rust still verifies
Minisign, SHA-256, staged identity, drain receipts, and first-boot terminality.
Fixture verification does not claim a real production update transaction.

## Cleanup verification

The owner removed the former cutover backlog as prerequisites. Changes made by
the sole-runtime cleanup still need typed-bridge and Rust tests, platform-native
checks, complete affected Chromium profiles, production E2E isolation, package
payload verification, and exact source-specific receipts. The versioned E2E
manifest preserves all 41 v22 P0/P1 source journeys as immutable comparison data;
both native targets must retain equivalent automated journeys.

Remove obsolete Tauri build/runtime/renderer/E2E paths while preserving Rust data,
topology, operation, Macro and updater authority, the AppKit native host, and
consumed v22 data compatibility. Retaining the existing Tauri updater signer is
a build-tool choice, not a live desktop engine. Do not reinstate physical
multi-monitor, actual sleep/sign-out, four production transactions, or terminal
promotion as blockers. Removed requirements and old failures are never PASS.

## Preserve-session recovery

Single-role preserve-session recovery is defined in the
[recovery runbook](validation/session-recovery.md). Strict complete-data recovery
uses a separate Rust source-admission authority after isolated exact
verification. Only the explicitly supported source/native-platform combinations
are enabled; failed or missing legacy records are never automatically reset.

## Extensions

The additive [Extensions capability](extensions.md) keeps package and role
configuration authority in Rust and loads approved packages into role Sessions.
Its paired native and desktop journey gates are required before production use.

## Application graphics preferences

Chromium exposes application-wide GPU acceleration (default on), GPU rasterization
(auto/enabled/disabled), and hardware video decoding (auto/disabled) on the dedicated
Graphics settings page (`/settings?section=graphics`) in the General sidebar group. Rust owns the independent, revisioned `graphicsSettings` SQLite record.
It is local to the installation, excluded from portable export/import, and retained
when other state snapshots are replaced. A synchronous Node-API read applies the
record before Electron ready; missing preferences use defaults and unreadable
preferences fail startup without repair or writes. These controls apply only to
the sole Electron runtime; the retired Tauri/System WebView shell remains removed.

Saved preferences and the current process's applied preferences remain distinct.
The GPU master switch suppresses subordinate overrides without erasing their
stored values. Rasterization uses only enable/disable-gpu-rasterization; video
decoding uses only disable-accelerated-video-decode; the GPU preference uses
only force_high_performance_gpu, which selects the dedicated GPU on dual-GPU
Windows laptops and Intel Macs. High performance is the default GPU preference
(older records without the field included), so default settings add only that
switch; Automatic leaves GPU selection to the system.
No blocklist, sandbox, driver workaround, ANGLE, frame cadence or page-quality
bypass is introduced. Restart passes the existing renderer quit guard and the
exact clean Core shutdown before Electron schedules relaunch.

GPU feature status originates from Electron's gpu-info-update event. The main
process publishes sequenced observations; complete information is requested on
page entry or refresh and stale promise results are discarded. Graphics information
is always visible in a separate settings group without a disclosure control. Diagnostics show
actual observations, missing fields remain unavailable, and errors never become
success through elapsed time. This feature does not sample frame rate or poll GPU
state. Both platforms exercise the paired GRAPHICS-SETTINGS-001 journeys.

## Version 36 input confinement

Version 36 removes native virtual-key codes from automatic CDP keyboard
commands, restores ordinary physical input to Chromium's default route, and
registers passive native observation at document readiness. Cleanup uses fresh
focus continuity within the same document and host. Overlay calls have typed
success/rejected/failed terminals; sequence diagnostics retain original effects,
confirmed prefixes, compensation, rollback and document provenance. Native
menus read committed projections and cancel stale intents. Presentation event
subscriptions stop before clean-exit admission closes. Stored Macro semantics
and the sole Electron runtime remain unchanged.

### Foreground completion and temporary window names

A user launch claims native foreground once, before navigation. Explicit saved-window
Show uses the first native tab admission; restored Role navigation returns the
existing pending-completion receipt so Show cannot wait until hydration finishes.
Subsequent tabs and automatic recovery remain focus-neutral. Completion only
projects ready/running ownership and never reveals or focuses a window, even if
the launch tab remains selected. A newer external application, launcher, runtime
window or tab selection owns focus. Restore hydration never requests focus.
Electron 43 can finish a standalone Role's content responder handoff after that
explicit admission, once the Role becomes ready. The follower consumes the handoff
once, rechecking the exact selected tab, window and surface generations, topology
revision, native foreground/focus and surface visibility. It never activates a
window, chooses a workspace surface, or retries after background completion.
AppKit document readiness only registers passive native input observation; it
never restores launcher focus or queues a later key-window activation.
A committed user tab activation also projects an optional
`contentFocusTabId`, through the AppKit projection on macOS and the ownership
projection on Windows. After native selection and surface visibility commit, the
same content-only handoff restores the selected standalone Role WebContents,
preserving its DOM focus target. Passive layout/restore projections and duplicate
or superseded activations do not grant focus. Native blur/hide/close/failure,
cancellation, a newer selection, or replaced ownership revokes pending handoff;
readiness never reactivates a background host. AppKit physical Ctrl+Tab/Shift
release continues through the native modifier handoff; Windows retains the
explicit untrusted focus-cleanup release in the old document. Tests require its
observable DOM key state to clear and all subsequent physical input to remain
trusted with neutral modifier flags. Windows main-process
`before-input-event` owns Ctrl+Tab/Shift+Ctrl+Tab before the Role overlay or native
menu fallback and uses this same exact selected-Role handoff, including a
selection made while that Role is loading. An explicit Windows selection of a
loading tab focuses the same foreground host's local chrome once, so hiding the
previous Role never strands keyboard navigation without a Chromium responder.
Passive loading projections do not focus chrome; readiness retains the exact,
revocable Role handoff. No Escape interception
or DOM canvas focus is introduced.
Missing persisted window names project as empty
native titles on macOS and Windows. Windows shell document titles cannot replace
the Core-owned title. These restore existing selection and naming semantics.

### v40 background-compatible macro input

The owner selected Canvas-compatible keyboard and pointer delivery as the default
for every Macro, including existing definitions, on 2026-09-14. The complete
invocation uses the fixed original Canvas in the main document. An embedded
verification frame keeps physical focus while Macro steps continue through the
private isolated-world endpoint with `isTrusted=false`. Core still serializes
key ownership, scheduling, cleanup and terminality. There is no automatic
transport switch, original-action retry, data migration, or verification solver.
See [Trusted Input Receipts](contracts/system-runtime/trusted-input-receipts.md)
for the distinct compatible receipt guarantee.

Main disables Chromium's `IntensiveWakeUpThrottling` before the app is ready, on
both platforms. A silent role that stays hidden for a minute therefore keeps one
timer wake-up per second instead of one per minute, so a game loop driven by
timers still processes the macro input sent to it. Hidden roles use slightly more
CPU as a result; Chromium's ordinary once-per-second throttling stays in force.

## Chromium v43 compatible modifier overlap

Canvas-compatible macro effects now share exact-side physical/Core modifier
ownership handling, including zero-event adoption and ownership-release receipts.
See [Compatible Macro Input](contracts/system-runtime/compatible-macro-input.md) for v43 ordering and bounded diagnostic evidence.
The v42 physical modifier inheritance and existing second-press stop behavior
remain in effect.

## Chromium v44 live tab tearout

RuntimeKernel owns the event-bound drag session, original host generation,
monotonic event sequence, current logical tab owner, and one provisional host.
The retained AppKit dragging callbacks and the scoped Windows native desktop
pointer stream feed the same privileged controller. Motion may coalesce, but
release, cancellation, supersede, and stream retirement are terminal barriers.
Windows renderer projections do not cancel a held gesture. Geometry comes from
the authenticated local toolbar; Role/Website pages cannot submit drag intents.

Leaving all live tab strips creates one transient window for a multi-tab source;
a single-tab source retains its window identity. The real Chromium surfaces move
without navigation or Session replacement. Re-entry commits the destination's
order and selection through Core. Provisional windows do not invoke saved-window
creation; the existing menu's explicit new-window save remains separate. Empty
source/provisional hosts retire only after the source gesture ends. Native mouse
pass-through leases are exact-session scoped and released on every terminal path.
Cancellation retains the last committed topology rather than restoring a source
snapshot. Unknown native transfer results remain failures or indeterminate; no
polling, deadline success, or transport fallback is introduced.

A held Chromium tab retains its pending activation attempt across accepted host
transfers; eventual readiness and persistence resolve its current Core owner.
Workspace layout specifications follow the committed host before loading overlays
are projected. A failure after native commit quarantines the affected hosts;
it never retries the transfer or claims an untouched source. Geometry reads
respect native desktop occlusion, and the primary display origin preserves
negative coordinates for monitors above or left of it.

The additive event/receipt records are generated from Rust. No SQLite, portable,
role-storage, updater, or v22/v23 consumed-data schema changes are required.
Desktop journey 046 uses real desktop input and inspects the floating window
while the button remains held on each supported platform.

## Chromium v45 physical modifier reconciliation

A trusted physical keyboard event with a cleared modifier-family flag releases
stale page-observed sides before shortcut admission. Core ownership remains
intact; only the last holder sends an exact-target release. Armed macro input,
projection input and forwarded events cannot provide physical release evidence.
See [Compatible Macro Input](contracts/system-runtime/compatible-macro-input.md).

## Chromium v46 receipt recovery

The compatible route retains submitted-input uncertainty across Core rollback and
empty cleanup. Only matching release receipts or authoritative document/surface
retirement remove that uncertainty. Rejected receipt diagnostics identify the
exact failing check and distinguish reported counts from validated delivery; see
[Compatible Macro Input](contracts/system-runtime/compatible-macro-input.md).

## Chromium v47 Workspace Web navigation receipts

Workspace Web load failures return a dedicated Core receipt with operation,
window/generation, tab/attempt, surface/generation, committed runtime revision,
and accepted/superseded status. The ownership-only BrowserRuntimeSnapshot has
no window topology and must never serve as a failure acknowledgement. Rust
serializes ownership checks and degradation through its runtime sequence; stale
observations do not affect a replacement owner. Electron validates every receipt
field and logs bounded identifiers, event source and error code without URLs.

Chromium document and main-frame in-page commits complete toolbar navigation.
Loading is separate presentation state. Each WebContents has one current
navigation; a new action supersedes the previous observer before submission.
Cancellation (including ERR_ABORTED), destruction and renderer termination settle
pending work explicitly. Old loadURL rejections and mismatched URL events cannot
complete newer navigation. The toolbar does not queue Home behind a network
response and uses no polling, retries or deadlines. Navigation failures remain
visible in the slot's trusted chrome, retaining Home and Reload; Web errors do
not reveal the main application window.

The entrance's media section explains in all four locales that DRM-dependent
services can require a supported external browser. This release does not add a
CDM or claim Netflix playback. Existing DRM permission policy stays unchanged.
