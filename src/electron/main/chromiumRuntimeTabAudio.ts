import type { ChromiumRuntimeTabRecord, ChromiumRuntimeWindowRecord } from
  "./chromiumRuntimeAppKitProjection";
import type { ChromiumRuntimeHostFactoryPort } from "./chromiumRuntimeHostPorts";

/**
 * EventBound: Chromium's audible events and Core's mute effect own a tab's audio.
 * A host reads both when it commits a projection and is told when either moves.
 */
export class ChromiumRuntimeTabAudio {
  readonly #audibleSurfaces = new WeakMap<ChromiumRuntimeTabRecord, Set<object>>();
  readonly #tabs: ReadonlyMap<string, ChromiumRuntimeTabRecord>;
  readonly #windows: ReadonlyMap<string, ChromiumRuntimeWindowRecord>;

  constructor(
    hosts: ChromiumRuntimeHostFactoryPort,
    tabs: ReadonlyMap<string, ChromiumRuntimeTabRecord>,
    windows: ReadonlyMap<string, ChromiumRuntimeWindowRecord>
  ) {
    this.#tabs = tabs;
    this.#windows = windows;
    hosts.bindTabAudio?.((tabId) => {
      const tab = this.#tabs.get(tabId);
      return tab ? { audible: this.#audible(tab), audioMuted: tab.audioMuted } : null;
    });
  }

  /** The audible listener of one exact surface generation of this tab. */
  observe(tab: ChromiumRuntimeTabRecord, surface: object): (audible: boolean) => void {
    return (audible) => {
      const before = this.#audible(tab);
      const surfaces = this.#audibleSurfaces.get(tab) ?? new Set();
      if (audible) surfaces.add(surface);
      else surfaces.delete(surface);
      this.#audibleSurfaces.set(tab, surfaces);
      if (this.#audible(tab) !== before) this.changed(tab);
    };
  }

  changed(tab: ChromiumRuntimeTabRecord): void {
    this.#windows.get(tab.windowId)?.host.refreshAppKitTabAudio?.();
  }

  #audible(tab: ChromiumRuntimeTabRecord): boolean {
    return (this.#audibleSurfaces.get(tab)?.size ?? 0) > 0;
  }
}
