# WebView Policy and Performance

This document is part of [System WebView Runtime Contract version 22](../../system-webview-runtime-contract.md). The entry document owns the contract version and routes readers to the minimum normative section required for a task.

## WebGL performance policy

Production does not expose a WebGL process-path setting. It never changes DPR,
canvas backing dimensions, WebGL context attributes, or page content.

Bundled Chromium owns the WebGL execution path on both platforms. Startup sets
only the switches selected by the
[application graphics preferences](../../chromium-runtime-migration.md#application-graphics-preferences).
Production arguments never include GPU VSync, frame-limit, in-process GPU,
ANGLE selection, or sandbox-disabling flags.

The owner retired the high-refresh preference and foreground performance
measurement on 2026-09-06. Rion leaves frame cadence to the browser engine.
Retired persisted or imported performance settings are ignored and omitted from
current settings. The settings UI, sample IPC/events, page probes, native
power/thermal probes and diagnostic sample export are removed. General log and
runtime diagnostics export remains available.

Production macOS bundles and ordinary development bundles declare
`LSSupportsGameMode=true` and the games application category. macOS activates
Game Mode only after the user enters native fullscreen and deactivates it after
fullscreen exits; the metadata does not force a window state and is not
performance evidence.

The loopback `/webgl-120` fixture supplies WebGL1 with `antialias:false`, native
DPR/backing size, a drift-corrected 120 Hz timer loop, a separate rAF loop, five
10-second samples after a 30-second warmup, and an optional 10-minute soak. It
only produces measurements; reducing quality never counts as an improvement. The
`flyff-like` profile reproduces the measured ratio of
draw, uniform, buffer, texture, and vertex-attribute state calls without adding
an artificial per-frame `gl.flush()`.


## Popup, security, and capability policy

### Workspace Website surfaces

A workspace slot contains exactly one of a Role, a Website, or nothing. A
Website has no configurable name or start URL. Missing `web.lastUrl` resolves to
the packaged `rion-start://home/` entrance; otherwise launch resumes the last
successfully committed canonical HTTP(S) main-frame URL. Home always returns to
the Rion entrance and clears `lastUrl`. Each Website owns a separate 40
logical-pixel local chrome WebContentsView above its remote content
WebContentsView. That sibling exposes Back, Forward, Reload, Home, and an
editable HTTP(S) URL/search field. A missing URL scheme becomes `https://`;
search text resolves to an encoded Google search, while non-HTTP(S) schemes and
credential-bearing URLs are rejected. Localized loading and failure indicators
follow exact native navigation events. Reload remains available while loading.
The first undragged mouse click into an unfocused address selects the full URL;
subsequent clicks and drags retain native selection behavior. No new keyboard
shortcuts or Tab interception are installed. The website DOM never contains Rion chrome,
while tab audio and window zoom continue through the shared native projection.

Workspace Websites are single-surface browsers and never create in-slot tabs.
Electron `default`, `foreground-tab`, and `background-tab` window-open
dispositions synchronously deny creation of another WebContents and enter an
ordered same-surface navigation lane. The lane accepts only canonical HTTP(S),
an unnamed or `_blank` target, and no POST body; successful main-frame navigation
creates ordinary Back history and updates `lastUrl`. `new-window` alone remains
eligible for the controlled popup lifecycle. Electron receives the original
URL-encoded or multipart POST envelope and referrer and creates the child in the
exact global-Web Session; Rion does not copy, clear, stop, or replay that
request. Unsupported dispositions and targets fail closed. This policy applies
only to Workspace Websites; Role popup semantics do not change.

All Workspace Websites and their controlled HTTP(S) popups share the single
Rion-owned `global-web` session rooted at
`web-profiles/global-web/chromium`. This store is isolated from every Role store
and from the renderer. Clearing it is rejected while any owning surface or popup
is live. Rion does not expose profile CRUD or make Chrome profiles a runtime
fallback.

Workspace Website surfaces do not receive macro overlay or trusted-input features.
Permission requests are denied by default, certificate failures are fail-closed,
and unsupported navigation/popup schemes are denied. YouTube is the baseline
media compatibility target. Netflix and other DRM services are best-effort:
availability depends on bundled Chromium's codec, EME, and account
policy and is not guaranteed by Rion Studio.

Website-initiated fullscreen on a Workspace Website or its controlled popup is
contained to that Chromium viewport. Its content sets
`disableHtmlFullscreenWindowResize`; the exact `enter-html-full-screen` and
`leave-html-full-screen` events hide the sibling chrome, expand the website
content surface to the complete slot envelope, and restore both. No timer,
polling loop, or injected page policy establishes fullscreen truth.

Contained fullscreen never changes the owning Rion native window state or the
geometry of sibling Workspace slots. Role/Game surfaces and user-initiated Rion
window fullscreen are outside this policy. Sites that depend on a proprietary
DRM fullscreen path remain best-effort and must not fall back to owner-window
fullscreen.

Popups without a managed Role/Website owner, without an explicit `new-window`
disposition for Website content, or with an unsupported scheme are synchronously
denied. Eligible requests return Electron `allow` with fixed security overrides;
no custom `createWindow` callback exists. Electron creates one hidden,
focus-disabled, standard BrowserWindow and the original WebContents. The
opener's `did-create-window` observation installs nested-popup denial, lifecycle,
failure, zoom, trusted-title, scripted-bounds, ownership, and canonical
main-frame navigation handling before Core can permit visibility. Failure at
any stage closes the provisional BrowserWindow and records the exact terminal
receipt. Popup resource and subframe activity never participates in the Role
input-fence transaction.

Both platforms use this Electron BrowserWindow popup. On macOS its native parent
is the exact retained AppKit Game Window BaseWindow, but the popup itself does
not attach the AppKit controller, expose an AppKit identity, or join the tab
projection. Its non-page-controlled title is `Rion Popup — <hostname>` and
updates only after canonical main-frame commits. It has no HTML address bar.

`capabilityEvidence` reports each capability's runtime probe, policy mode,
evidence stage, and failure reason. `supported`, `degraded`, `unsupported`, and
`disabled` are explicit states; no feature may infer support solely from the
operating system name.
