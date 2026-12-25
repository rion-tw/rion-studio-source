import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(import.meta.dirname, "..");

async function source(path: string): Promise<string> {
  return readFile(resolve(repositoryRoot, path), "utf8");
}

describe("Chromium Macro native-effect exact replacement source", () => {
  it("uses visible authoring/start/stop and event-bound compatible fixture evidence", async () => {
    const [spec, fixture] = await Promise.all([
      source("e2e/desktop/specs/chromium-macro-native-effect.e2e.ts"),
      source("scripts/runtimeAuthorityFixtureServer.mjs")
    ]);

    for (const marker of [
      "CHROMIUM-MACOS-APPKIT-MACRO-NATIVE-EFFECT-018",
      "CHROMIUM-WINDOWS-MACRO-NATIVE-EFFECT-018",
      "button[aria-label='New macro']",
      'selectOption(0, "Key", "A")',
      'selectOption(2, "Mouse button", "Middle click")',
      'selectOption(3, "Mouse button", "Right click")',
      'button[aria-label=\'Start\']',
      'button[aria-label=\'Stop\']',
      "expectLiveRoleRuntime",
      "semanticEvents = Promise.all",
      'kind: "auxclick"',
      'kind: "contextmenu"',
      "fixtureEvents",
      "isTrusted: false",
      "buttons: 4",
      "buttons: 2",
      "visible: true",
      "electronDesktopE2eRoleSessionRuntime",
      "appKitIdentity"
    ]) {
      expect(spec).toContain(marker);
    }
    expect(fixture).toContain("button: Number.isInteger(input.button)");
    expect(fixture).toContain("buttons: Number.isInteger(input.buttons)");
    for (const forbiddenAction of [
      'rendererCall("createMacro"',
      'rendererCall("updateMacro"',
      'rendererCall("launchRole"',
      'rendererCall("startMacro"',
      'rendererCall("stopMacro"',
      "focusMainApplicationWindow",
      "electronDesktopE2eInput"
    ]) {
      expect(spec).not.toContain(forbiddenAction);
    }
  });

  it("shows the tools button before dragging it and refocuses the main window before reading Settings", async () => {
    const drag = await source("e2e/desktop/specs/chromium-macro-tool-button-drag.ts");
    const journey = drag.slice(
      drag.indexOf("export async function exerciseMacroToolButtonDrag"),
      drag.indexOf("async function showToolButton")
    );
    const order = [
      "await showToolButton();",
      "await focusGameWindow(role);",
      "await withRolePageTarget(",
      "await electronDesktopE2eFocusMainWindow();",
      "await openInterfaceSettings();"
    ].map((marker) => journey.indexOf(marker));

    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((left, right) => left - right));
    expect(drag).toContain("button[role='switch'][aria-label='Show macro tools button']");
  });

  it("pairs separate AppKit and Windows foreground-only replacement verdicts", async () => {
    const manifest = JSON.parse(await source("docs/e2e-coverage.json")) as {
      journeys: Array<Record<string, unknown>>;
      profiles: Record<string, { phases: string[]; specs: string[] }>;
    };
    const journeys = manifest.journeys.filter((journey) =>
      journey.coverageGroup === "chromium-v23-macro-native-effect"
    );

    expect(journeys).toHaveLength(2);
    expect(journeys.map((journey) => journey.platforms)).toEqual([
      ["macos"],
      ["windows"]
    ]);
    for (const journey of journeys) {
      expect(journey.replaces).toEqual(["MACRO-NATIVE-EFFECT-003"]);
      expect(journey.priority).toBe("P0");
      expect(journey.feature).toBe("macros");
      expect(journey.kind).toBe("ui");
      expect(journey.risk).toBe("native");
      expect(journey.outcomes).toEqual(["success", "failure"]);
      expect(journey.phases).toEqual(["chromium-macro-native-effect"]);
      expect(journey.spec).toBe(
        "e2e/desktop/specs/chromium-macro-native-effect.e2e.ts"
      );
    }
    for (const profile of [
      manifest.profiles["chromium-macos-appkit-smoke"],
      manifest.profiles["chromium-windows-smoke"]
    ]) {
      expect(profile?.phases).toContain("chromium-macro-native-effect");
      expect(profile?.specs).toContain(
        "e2e/desktop/specs/chromium-macro-native-effect.e2e.ts"
      );
    }
  });

  it("locks production CDP ownership, native guards, and exact SQLite ownership", async () => {
    const [
      registration,
      contract,
      main,
      windowsRuntime,
      transport,
      session,
      adapterTest,
      coreTest,
      physicalProbe,
      runner,
      journeyEvidence,
      evidence,
      phaseSpecs
    ] = await Promise.all([
      source("src/electron/main/chromiumRuntimeRegistration.ts"),
      source("src/electron/main/windowsChromiumTrustedInputContract.ts"),
      // The macOS composition moved beside index.ts; read both as one main owner.
      Promise.all([
        source("src/electron/main/index.ts"),
        source("src/electron/main/macosAppKitTrustedInputComposition.ts")
      ]).then(parts => parts.join("\n")),
      source("src/electron/main/windowsChromiumTrustedInputRuntime.ts"),
      source("src/electron/main/chromiumCdpInputTransport.ts"),
      source("src/electron/main/chromiumCdpInputSession.ts"),
      source("tests/electron-windows-chromium-trusted-input-adapter.test.ts"),
      source("crates/rion-core/src/macro_runtime/tests/behavior_10_trusted_input_recovery_restarts_eligible_roots.rs"),
      source("scripts/electronWindowsChromiumTrustedInputProbe.cjs"),
      Promise.all([source("scripts/runDesktopE2e.mjs"), source("scripts/desktopE2ePhaseTopology.mjs")])
        .then(parts => parts.join("\n")),
      source("scripts/desktopE2eChromiumJourneyEvidence.mjs"),
      source("scripts/desktopE2eChromiumMacroNativeEffectEvidence.mjs"),
      source("e2e/desktop/phaseSpecs.ts")
    ]);

    expect(registration).toMatch(
      /trustedInput: "supported",\n\s+backgroundInput: "supported"/u
    );
    expect(contract).not.toContain("WINDOWS_CHROMIUM_TRUSTED_INPUT_ABI_VERSION");
    expect(main).toContain('platform: "darwin"');
    expect(main).toContain("new ChromiumCdpInputTransport");
    expect(windowsRuntime).toContain('platform: "win32"');
    expect(windowsRuntime).toContain("new ChromiumCdpInputTransport");
    expect(main).not.toContain("submitNativeBackgroundKey");
    expect(windowsRuntime).not.toContain("ChromiumViewInputSubmission");
    expect(transport).toContain("The sole production Chromium input submission owner");
    expect(transport).not.toMatch(/fallback|reconnect/u);
    expect(session).toContain('"Input.dispatchKeyEvent" | "Input.dispatchMouseEvent"');
    for (const forbiddenMethod of ["Runtime.evaluate", "Network.", "Storage.", "Target."]) {
      expect(session).not.toContain(forbiddenMethod);
    }
    expect(adapterTest).toContain("accepts exact hidden delivery without changing");
    expect(coreTest).toContain(
      "foreground_required_is_an_ordinary_terminal_failure_without_input_recovery"
    );
    expect(coreTest).toContain("runtime.input_recovery_for_role(\"r1\").unwrap().is_none()");
    expect(physicalProbe).toContain(
      'candidateEvidence: "foreground-and-hidden-product-path"'
    );
    expect(physicalProbe).toContain('receipt.ownerKind !== "view"');
    expect(physicalProbe).not.toContain("projectWindowsChromiumInputHwnd");
    expect(physicalProbe).toContain("windowsChromiumViewParentBinding");
    expect(runner).toContain("chromiumJourneyPhaseDependencies");
    expect(runner).toContain("chromiumJourneyPhaseNamespaces");
    expect(runner).toMatch(
      /phase === "chromium-macro-native-effect"\s+\? "entity-persistence"/u
    );
    expect(journeyEvidence).toContain("chromiumMacroNativeEffectPhaseDependencies");
    expect(journeyEvidence).toContain("chromiumMacroNativeEffectPhaseNamespaces");
    expect(journeyEvidence).toContain("isChromiumMacroNativeEffectPhase(phase)");
    expect(evidence).toContain('"chromium-entity-persistence-lifecycle"');
    expect(evidence).toContain('steps[0].code === "KeyA"');
    expect(evidence).toContain('[undefined, "middle", "right"]');
    expect(evidence).toContain("restoreSession?.cleanExit === true");
    expect(phaseSpecs).toContain('"chromium-macro-native-effect"');
  });
});
