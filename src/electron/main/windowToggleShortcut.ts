import { isAssignableWindowToggleShortcut } from "../../shared/desktopCompanion";
import { RionBridgeError } from "../ipc/errors";

interface ToggledWindow {
  readonly id: number;
  isDestroyed: () => boolean;
  isMinimized: () => boolean;
  isVisible: () => boolean;
  minimize: () => void;
  restore: () => void;
}

export interface WindowVisibilityToggleInput {
  readonly platform: "darwin" | "win32";
  readonly application: {
    focus: (options?: { steal: boolean }) => void;
    hide?: () => void;
    isHidden?: () => boolean;
    show?: () => void;
  };
  /** Top-level windows only; owned windows follow their owner. */
  readonly topLevelWindows: () => readonly ToggledWindow[];
  readonly presentMainWindow: () => void;
}

/**
 * macOS hides the whole application, which also covers its AppKit windows.
 * Windows minimizes instead: a hidden game window would detach its page.
 */
export function createWindowVisibilityToggle(input: WindowVisibilityToggleInput): () => void {
  let minimized: readonly number[] = [];
  return () => {
    if (input.platform === "darwin") {
      if (input.application.isHidden?.() === true) {
        input.application.show?.();
        input.application.focus({ steal: true });
      } else input.application.hide?.();
      return;
    }
    const windows = input.topLevelWindows().filter((window) => !window.isDestroyed());
    const shown = windows.filter((window) => window.isVisible() && !window.isMinimized());
    if (shown.length > 0) {
      minimized = shown.map((window) => window.id);
      for (const window of shown) window.minimize();
      return;
    }
    const restored = windows.filter((window) => minimized.includes(window.id) && window.isMinimized());
    minimized = [];
    if (restored.length === 0) input.presentMainWindow();
    for (const window of restored) window.restore();
  };
}

export interface WindowToggleShortcutInput {
  readonly registry: {
    register: (accelerator: string, callback: () => void) => boolean;
    unregister: (accelerator: string) => void;
  };
  readonly toggle: () => void;
}

/** Owns the one system-wide chord; at most one is registered at a time. */
export class WindowToggleShortcut {
  readonly #input: WindowToggleShortcutInput;
  #registered: string | null = null;

  constructor(input: WindowToggleShortcutInput) {
    this.#input = input;
  }

  get registered(): string | null {
    return this.#registered;
  }

  /** Keeps the current chord when the requested one is refused. */
  replace(accelerator: string | undefined): void {
    const next = accelerator ?? null;
    if (next === this.#registered) return;
    if (next !== null && !this.#register(next)) {
      throw new RionBridgeError({
        code: "WINDOW_TOGGLE_SHORTCUT_UNAVAILABLE",
        message: "Another app or the system already uses this shortcut."
      });
    }
    this.dispose();
    this.#registered = next;
  }

  #register(accelerator: string): boolean {
    try {
      return isAssignableWindowToggleShortcut(accelerator) &&
        this.#input.registry.register(accelerator, this.#input.toggle);
    } catch {
      return false;
    }
  }

  dispose(): void {
    if (this.#registered !== null) this.#input.registry.unregister(this.#registered);
    this.#registered = null;
  }
}
