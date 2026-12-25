import {
  deferred,
  type Deferred,
  type MacosAppKitActiveSpacePort
} from "./macosAppKitRuntimeHostSupport";
import type {
  AppKitRuntimeHostIdentity,
  RawNativeAppKitRuntimeHost
} from "./macosAppKitRuntimePorts";

export function occupiesActiveMacosFullscreenSpace(
  controller: RawNativeAppKitRuntimeHost,
  identity: AppKitRuntimeHostIdentity
): boolean {
  try {
    return controller.occupiesActiveFullscreenSpace(identity);
  } catch {
    // Teardown never depends on this witness. Without it, a refused entry still
    // ends on AppKit's own failure event.
    return false;
  }
}

/**
 * EventBound: closing the window that owns the active fullscreen Space starts
 * its departure, and macOS 27 refuses other fullscreen entries until then. The
 * NSWorkspace active-Space change is the only signal that the Space is gone.
 */
export class MacosAppKitFullscreenSpaceDeparture {
  #departure: Deferred<void> | null = null;

  constructor(activeSpace: MacosAppKitActiveSpacePort) {
    activeSpace.subscribe(() => {
      const departure = this.#departure;
      this.#departure = null;
      departure?.resolve();
    });
  }

  get pending(): Promise<void> | null {
    return this.#departure?.promise ?? null;
  }

  begin(): void {
    this.#departure ??= deferred<void>();
  }
}
