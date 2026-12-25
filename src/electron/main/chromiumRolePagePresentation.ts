import type {
  GameBrowserSettingsRecord,
  MacroRunStatus,
  RolePageProjectionRecord
} from "../../shared/generated";
import { isBackgroundFrameRate, type BackgroundFrameRate } from "../../shared/backgroundFrameRate";
import {
  DEFAULT_GAME_EFFECT_SETTINGS,
  gameEffectRuntimeSettings,
  normalizeGameEffectSettings,
  type GameEffectRuntimeSettings
} from "../../shared/gameEffects";
import type { ChromiumRolePagePresentationMessage } from
  "../ipc/chromiumRolePagePresentationProtocol";
import type { ChromiumRoleSurfaceRegistry } from "./chromiumRoleSurfaceRegistry";
import type { ChromiumRuntimeExecutorSnapshot } from "./chromiumRuntimeSnapshot";

/** Bootstrap hand-off: the exact live role surface registry. */
export interface ChromiumRuntimeBootstrapPresentationPort {
  attachSurfaces: (
    surfaces: Pick<ChromiumRoleSurfaceRegistry, "activePageContents" | "roleForContents">
  ) => void;
  captureScreenshot?: (surface: Readonly<{ roleId: string; generation: number }>) => Promise<void>;
  openExtensionMenu?: (surface: Readonly<{ roleId: string; generation: number }>) => void;
}

export interface ChromiumRolePagePresentationInput {
  /** Presentation-only delivery to the exact live surface generation. */
  readonly send: (
    roleId: string,
    generation: number,
    message: ChromiumRolePagePresentationMessage
  ) => boolean;
  readonly snapshot: () => ChromiumRuntimeExecutorSnapshot | null;
}

function percentLabel(factor: number): string {
  return `${Math.round(factor * 100)}%`;
}

function sameRuntimeSettings(left: GameEffectRuntimeSettings, right: GameEffectRuntimeSettings): boolean {
  return left.enabled === right.enabled && left.brightness === right.brightness &&
    left.dimBrightSkills === right.dimBrightSkills && left.hideHitEffects === right.hideHitEffects &&
    left.density === right.density;
}

/**
 * Owns game-page presentation that is not authoritative state: effect
 * dimming levels, the drawing limit of pages nobody is working in and the
 * transient zoom indicator. Workspace divider ratios are drawn by each
 * platform's native divider indicators, never in the page. Core receipts,
 * macro statuses and settings snapshots are the only triggers.
 */
export class ChromiumRolePagePresentation {
  readonly #input: ChromiumRolePagePresentationInput;
  #effects: GameEffectRuntimeSettings = gameEffectRuntimeSettings(DEFAULT_GAME_EFFECT_SETTINGS);
  #effectsByRole: ReadonlyMap<string, GameEffectRuntimeSettings> = new Map();
  #frameRate: BackgroundFrameRate = 0;
  #fullFrameRateRoles: ReadonlySet<string> = new Set();
  #macroRoles: ReadonlySet<string> = new Set();

  constructor(input: ChromiumRolePagePresentationInput) {
    this.#input = input;
  }

  /** Answer for a role document's synchronous start-up request. */
  effectsForDocumentStart(roleId?: string | null): GameEffectRuntimeSettings {
    return (roleId ? this.#effectsByRole.get(roleId) : undefined) ?? this.#effects;
  }

  /** The page itself knows whether it has focus; this is its limit while it does not. */
  frameRateForDocumentStart(roleId?: string | null): BackgroundFrameRate {
    // A slowed page can miss a macro's short key press, so a macro runs at full speed.
    return roleId && (this.#fullFrameRateRoles.has(roleId) || this.#macroRoles.has(roleId))
      ? 0
      : this.#frameRate;
  }

  observeGameBrowserSettings(settings: GameBrowserSettingsRecord | undefined): void {
    if (!settings) return;
    const effects = gameEffectRuntimeSettings(normalizeGameEffectSettings(settings.effects));
    const frameRate = isBackgroundFrameRate(settings.backgroundFrameRate) ? settings.backgroundFrameRate : 0;
    if (sameRuntimeSettings(effects, this.#effects) && frameRate === this.#frameRate) return;
    this.#project(() => {
      this.#effects = effects;
      this.#frameRate = frameRate;
    });
  }

  /** Roles missing from the list follow the shared settings. */
  observeRolePages(records: readonly RolePageProjectionRecord[] | undefined): void {
    if (!records) return;
    this.#project(() => {
      this.#effectsByRole = new Map(records.flatMap(({ roleId, effects }) => effects
        ? [[roleId, gameEffectRuntimeSettings(normalizeGameEffectSettings(effects))] as const]
        : []));
      this.#fullFrameRateRoles = new Set(records.flatMap(({ roleId, fullFrameRate }) =>
        fullFrameRate ? [roleId] : []));
    });
  }

  observeMacroStatuses(statuses: readonly MacroRunStatus[]): void {
    const roles = new Set(statuses.flatMap(({ roleId, state }) =>
      state === "running" || state === "recovering" || state === "stopping" ? [roleId] : []));
    if (roles.size === this.#macroRoles.size && [...roles].every((role) => this.#macroRoles.has(role))) return;
    this.#project(() => { this.#macroRoles = roles; });
  }

  /** Sends each live page only the projections this change altered. */
  #project(change: () => void): void {
    const roles = (this.#input.snapshot()?.roles ?? []).map((role) => ({
      role,
      effects: this.effectsForDocumentStart(role.roleId),
      frameRate: this.frameRateForDocumentStart(role.roleId)
    }));
    change();
    for (const { role, effects, frameRate } of roles) {
      const settings = this.effectsForDocumentStart(role.roleId);
      const limit = this.frameRateForDocumentStart(role.roleId);
      if (limit !== frameRate) {
        this.#deliver(role.roleId, role.generation, Object.freeze({ type: "frameRate" as const, limit }));
      }
      if (!sameRuntimeSettings(settings, effects)) {
        this.#deliver(role.roleId, role.generation, Object.freeze({ type: "effects" as const, settings }));
      }
    }
  }

  showWindowZoom(windowId: string, zoomFactor: number): void {
    const snapshot = this.#input.snapshot();
    const window = snapshot?.windows.find(candidate => candidate.windowId === windowId);
    if (!snapshot || !window) return;
    const message = Object.freeze({ type: "zoomIndicator" as const, label: percentLabel(zoomFactor) });
    for (const role of snapshot.roles) {
      if (role.windowId === windowId && role.tabId === window.activeTabId) {
        this.#deliver(role.roleId, role.generation, message);
      }
    }
  }

  /** Reads the committed base zoom of the exact surface after its receipt. */
  showRoleZoom(roleId: string, generation: number): void {
    const role = this.#input.snapshot()?.roles.find(candidate =>
      candidate.roleId === roleId && candidate.generation === generation);
    if (role?.zoomFactor === undefined) return;
    this.#deliver(roleId, generation, Object.freeze({
      type: "zoomIndicator" as const,
      label: percentLabel(role.zoomFactor)
    }));
  }

  /** One short sentence on the page the person is looking at. */
  showNotice(roleId: string, generation: number, label: string): void {
    this.#deliver(roleId, generation, Object.freeze({ type: "notice" as const, label }));
  }

  #deliver(roleId: string, generation: number, message: ChromiumRolePagePresentationMessage): void {
    try {
      this.#input.send(roleId, generation, message);
    } catch {
      // A surface retiring during delivery has nothing left to present.
    }
  }
}
