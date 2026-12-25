# Build and Release

`docs/updater-transaction-contract.md` is the normative updater installation,
drain, restart, and recovery contract. The owner authorized the sole Electron
entry and retired the old migration backlog on 2026-09-09; see
`docs/chromium-migration-execution-ledger.md` and `docs/v22-configuration-delta.md`.

CI validates portable code on Linux and native Electron/Chromium on
`macos-latest` and `windows-latest`. Build/package commands do not launch the
application as validation. Explicit native integration and desktop E2E commands
have separate evidence.

`dev`, `build`, `package`, and `dist` target Electron. The desktop-release
workflows build the exact source SHA and reuse the existing release App,
updater keys, public endpoint, app identity, and asset names. No additional
GitHub environment, credential, or recovery infrastructure is required.
`@tauri-apps/cli` is retained only as the existing updater signing tool; it is
not a desktop runtime dependency. Private signing keys must be removed from
build, runtime, and test subprocess environments and exposed only to the signer.

Distribution/signing constraints are in root `AGENTS.md`.
Compressed distribution budgets account for bundled Chromium: 256 MiB for each
macOS archive/DMG and 128 MiB for the Windows installer. The prior Windows
fixture was about 97 MiB; these are size limits, not performance settings.

Automatic releases inherit the exact successful CI SHA. A manual candidate
requires the reusable CI quality workflow. Publication and latest restoration
execute control code only from protected main, preserve immutable tags and
non-identical-asset rejection, and use the existing durable latest lease and
exact acknowledgement/readback checks. Sources may be a previously published
v22 or Electron package; every new or restored target must be Electron.
Production publication is outside the cleanup task and must not be dispatched.

The release preflight runs beside CI on every push to main. It builds the signed
candidate, proves the installer upgrade from the public latest release, and
records that release's immutable ID. It only reads public state. After CI
succeeds, the Release workflow accepts the preflight only when it concluded
successfully, recorded a proven upgrade, planned the current version, and
upgraded from the release that is still the public latest; a changed version or
latest release dispatches a new preflight. Only then does semantic-release create
an immutable tag and private draft. The existing finalization workflow verifies
the complete signed asset inventory before publication. Asset transfers run side
by side, and each one must pass its own size, digest, and byte checks. The
publisher job installs no npm packages, because it holds the public writer token.
Resume Release recovers an existing tag, with its own upgrade proof, without
deleting tags or overwriting non-identical assets.
Published-source documentation is mirrored only for the actual latest release.

Historical fixture, physical, and production-update evidence retains its original
classification. Physical dual-monitor, actual sleep/sign-out, four production
update transactions, and terminal promotion are no longer execution gates.
New cleanup changes still require relevant native tests, complete affected E2E
profiles, package verification, and exact source-specific receipts.
