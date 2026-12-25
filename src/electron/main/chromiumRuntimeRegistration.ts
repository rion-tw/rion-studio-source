import type {
  BrowserRuntimeRegistrationRecord,
  EngineCapabilitySnapshotRecord
} from "../../shared/generated";
import { RionBridgeError } from "../ipc/errors";

export const ELECTRON_CHROMIUM_RUNTIME_CONTRACT_VERSION = 48;

const CAPABILITY_KEYS = [
  "navigation",
  "persistentSession",
  "trustedInput",
  "backgroundInput",
  "frameEvaluation",
  "popup",
  "audioMute",
  "customFonts",
  "downloads",
  "fileUpload",
  "permissions",
  "dialogs",
  "certificateHandling"
] as const satisfies ReadonlyArray<keyof EngineCapabilitySnapshotRecord>;

/**
 * Exact capability evidence for this bootstrap slice.
 *
 * Navigation and persistent sessions have authoritative Electron events and
 * storage-flush coverage. Audio is Core-owned, owner-generation-fenced, applied
 * with exact Chromium readback, and compensates both native and logical state.
 * Custom fonts use a bounded Core payload plus exact role-generation/document
 * application receipts; the remote page receives data but no privileged API.
 */
export const WINDOWS_CHROMIUM_BOOTSTRAP_CAPABILITIES = Object.freeze({
  navigation: "supported",
  persistentSession: "supported",
  trustedInput: "supported",
  backgroundInput: "supported",
  frameEvaluation: "degraded",
  popup: "supported",
  audioMute: "supported",
  customFonts: "supported",
  downloads: "disabled",
  fileUpload: "supported",
  permissions: "degraded",
  dialogs: "supported",
  certificateHandling: "supported"
} satisfies EngineCapabilitySnapshotRecord);

export const MACOS_APPKIT_CHROMIUM_CAPABILITIES = Object.freeze({
  navigation: "supported",
  persistentSession: "supported",
  trustedInput: "supported",
  backgroundInput: "supported",
  frameEvaluation: "degraded",
  popup: "supported",
  audioMute: "supported",
  customFonts: "supported",
  downloads: "disabled",
  fileUpload: "supported",
  permissions: "degraded",
  dialogs: "supported",
  certificateHandling: "supported"
} satisfies EngineCapabilitySnapshotRecord);

export const UNAVAILABLE_CHROMIUM_CAPABILITIES = Object.freeze(
  Object.fromEntries(CAPABILITY_KEYS.map((key) => [key, "disabled"])) as
    EngineCapabilitySnapshotRecord
);

interface ChromiumRuntimeRegistrationInput {
  readonly appKit?: Readonly<{
    adapterVersion: string;
    capabilities: EngineCapabilitySnapshotRecord;
  }>;
  readonly chromiumVersion: string;
  readonly electronVersion: string;
  readonly platform: "darwin" | "win32";
}

function registrationError(code: string, message: string): RionBridgeError {
  return new RionBridgeError({ code, message });
}

function adapterVersion(electronVersion: string, chromiumVersion: string): string {
  const version = `electron-${electronVersion}+chromium-${chromiumVersion}`;
  if (
    version.length > 64 ||
    !/^[+._0-9A-Za-z-]+$/u.test(version)
  ) {
    throw registrationError(
      "ELECTRON_CHROMIUM_ADAPTER_VERSION_INVALID",
      "Electron reported an invalid Chromium runtime adapter version."
    );
  }
  return version;
}

function copyCapabilities(
  capabilities: EngineCapabilitySnapshotRecord
): EngineCapabilitySnapshotRecord {
  const statuses = new Set(["supported", "degraded", "unsupported", "disabled"]);
  if (CAPABILITY_KEYS.some((key) => !statuses.has(capabilities[key]))) {
    throw registrationError(
      "ELECTRON_CHROMIUM_CAPABILITIES_INVALID",
      "The Chromium runtime adapter reported an invalid capability status."
    );
  }
  return Object.fromEntries(
    CAPABILITY_KEYS.map((key) => [key, capabilities[key]])
  ) as EngineCapabilitySnapshotRecord;
}

function capabilityAvailable(status: string): boolean {
  return status === "supported" || status === "degraded";
}

function baselineAvailable(capabilities: EngineCapabilitySnapshotRecord): boolean {
  return capabilityAvailable(capabilities.navigation) &&
    capabilityAvailable(capabilities.persistentSession) &&
    capabilityAvailable(capabilities.audioMute);
}

export function buildChromiumRuntimeRegistration(
  input: ChromiumRuntimeRegistrationInput
): BrowserRuntimeRegistrationRecord {
  const shellAdapterVersion = adapterVersion(
    input.electronVersion,
    input.chromiumVersion
  );
  if (input.platform === "win32") {
    const capabilities = copyCapabilities(WINDOWS_CHROMIUM_BOOTSTRAP_CAPABILITIES);
    const available = baselineAvailable(capabilities);
    return {
      contractVersion: ELECTRON_CHROMIUM_RUNTIME_CONTRACT_VERSION,
      platform: "windows",
      engine: "chromium",
      adapterVersion: shellAdapterVersion,
      available,
      capabilities,
      ...(available ? {} : { failureReason: "runtime-creation-failed" })
    };
  }

  if (!input.appKit) {
    return {
      contractVersion: ELECTRON_CHROMIUM_RUNTIME_CONTRACT_VERSION,
      platform: "macos",
      engine: "chromium",
      adapterVersion: shellAdapterVersion,
      available: false,
      capabilities: copyCapabilities(UNAVAILABLE_CHROMIUM_CAPABILITIES),
      failureReason: "runtime-creation-failed"
    };
  }

  // macOS evidence is platform-specific and complete. Never infer a native
  // AppKit/Chromium capability from the Windows Electron host implementation.
  const capabilities = copyCapabilities(input.appKit.capabilities);
  const trustedInputAvailable = capabilities.trustedInput === "supported";
  const available = baselineAvailable(capabilities) && trustedInputAvailable;
  const nativeAdapterVersion = input.appKit.adapterVersion;
  if (
    nativeAdapterVersion.length === 0 ||
    nativeAdapterVersion.length > 64 ||
    nativeAdapterVersion.trim() !== nativeAdapterVersion ||
    [...nativeAdapterVersion].some((character) => character.codePointAt(0)! <= 0x1f)
  ) {
    throw registrationError(
      "ELECTRON_MACOS_APPKIT_ADAPTER_VERSION_INVALID",
      "The AppKit runtime adapter reported an invalid version."
    );
  }
  return {
    contractVersion: ELECTRON_CHROMIUM_RUNTIME_CONTRACT_VERSION,
    platform: "macos",
    engine: "chromium",
    adapterVersion: nativeAdapterVersion,
    available,
    capabilities,
    ...(available
      ? {}
      : {
          failureReason: trustedInputAvailable
            ? "runtime-creation-failed" as const
            : "trusted-input-unavailable" as const
        })
  };
}

export function validateRegistrationReceipt(
  expected: BrowserRuntimeRegistrationRecord,
  received: BrowserRuntimeRegistrationRecord
): void {
  const identityMatches = received.contractVersion === expected.contractVersion &&
    received.platform === expected.platform &&
    received.engine === expected.engine &&
    received.adapterVersion === expected.adapterVersion &&
    received.available === expected.available &&
    received.failureReason === expected.failureReason;
  const capabilitiesMatch = CAPABILITY_KEYS.every(
    (key) => received.capabilities[key] === expected.capabilities[key]
  );
  if (!identityMatches || !capabilitiesMatch) {
    throw registrationError(
      "ELECTRON_CHROMIUM_REGISTRATION_MISMATCH",
      "Core did not retain the exact Chromium runtime registration."
    );
  }
}
