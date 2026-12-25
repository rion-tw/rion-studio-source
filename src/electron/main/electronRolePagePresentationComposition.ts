import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

import type { CoreEvent } from "../../shared/generated";
import type { GameEffectRuntimeSettings } from "../../shared/gameEffects";
import {
  CHROMIUM_ROLE_GAME_EFFECTS_SYNC_CHANNEL,
  CHROMIUM_ROLE_GAME_EFFECTS_TRACE_CHANNEL,
  CHROMIUM_ROLE_GAME_EFFECTS_TRACE_LINE_LIMIT,
  CHROMIUM_ROLE_PAGE_PRESENTATION_CHANNEL,
  type ChromiumRoleGameEffectsStart
} from "../ipc/chromiumRolePagePresentationProtocol";
import type { ElectronCoreCommandPort } from "./coreApiDispatcher";
import {
  ChromiumRolePagePresentation,
  type ChromiumRuntimeBootstrapPresentationPort
} from "./chromiumRolePagePresentation";
import type { ChromiumRoleSurfaceRegistry } from "./chromiumRoleSurfaceRegistry";
import type { ChromiumRuntimeExecutorSnapshot } from "./chromiumRuntimeSnapshot";

interface SyncIpcEvent { readonly sender?: unknown; returnValue: unknown }

export interface ElectronRolePagePresentationCompositionInput {
  readonly core: ElectronCoreCommandPort & {
    subscribeCoreEvents: (listener: (event: CoreEvent) => void) => () => void;
  };
  readonly ipcMain: {
    on: (channel: string, listener: (event: SyncIpcEvent, message?: unknown) => void) => unknown;
    removeListener: (channel: string, listener: (event: SyncIpcEvent, message?: unknown) => void) => unknown;
  };
  readonly snapshot: () => ChromiumRuntimeExecutorSnapshot | null;
  /** Diagnostic record of the projection each session starts with or changes to. */
  readonly log?: (effects: GameEffectRuntimeSettings) => void;
  /**
   * Development builds only: role pages trace their blended draws and each
   * summary line is appended here (see docs/game-effects.md).
   */
  readonly traceFile?: string;
}

/** A trace session stops appending past this size; restart to begin a new file. */
const TRACE_FILE_LIMIT = 32 * 1024 * 1024;

export interface ElectronRolePagePresentationComposition {
  readonly presentation: ChromiumRolePagePresentation;
  readonly bootstrapPort: ChromiumRuntimeBootstrapPresentationPort;
  /** The live page of one exact surface, or null once it was replaced. */
  readonly pageContents: ChromiumRoleSurfaceRegistry["activePageContents"];
  /** Resolves after the first authoritative settings read. */
  readonly start: () => Promise<void>;
  readonly dispose: () => void;
}

/**
 * Settings follow Core `stateChanged` events through one coalescing read
 * lane, running macros follow Core `macroStatuses` events directly, and role
 * documents read the cached projection synchronously at start.
 */
export function createElectronRolePagePresentation(
  input: ElectronRolePagePresentationCompositionInput
): ElectronRolePagePresentationComposition {
  let surfaces: Pick<ChromiumRoleSurfaceRegistry, "activePageContents" | "roleForContents"> | null = null;
  const presentation = new ChromiumRolePagePresentation({
    send: (roleId, generation, message) => {
      const contents = surfaces?.activePageContents(roleId, generation);
      contents?.send(CHROMIUM_ROLE_PAGE_PRESENTATION_CHANNEL, message);
      return Boolean(contents);
    },
    snapshot: input.snapshot
  });
  const onSync = (event: SyncIpcEvent) => {
    // A synchronous request must always receive an answer.
    try {
      const roleId = event.sender ? surfaces?.roleForContents(event.sender) : null;
      const start: ChromiumRoleGameEffectsStart = {
        effects: presentation.effectsForDocumentStart(roleId),
        frameRate: presentation.frameRateForDocumentStart(roleId),
        trace: input.traceFile !== undefined
      };
      event.returnValue = start;
    } catch {
      event.returnValue = null;
    }
  };
  let traceBytes = 0;
  let traceLane: Promise<unknown> = input.traceFile
    ? mkdir(dirname(input.traceFile), { recursive: true }).catch(() => undefined)
    : Promise.resolve();
  const onTrace = (_event: SyncIpcEvent, message?: unknown) => {
    const file = input.traceFile;
    if (!file || typeof message !== "string" || message.length > CHROMIUM_ROLE_GAME_EFFECTS_TRACE_LINE_LIMIT) return;
    if (traceBytes + message.length > TRACE_FILE_LIMIT) return;
    traceBytes += message.length + 1;
    // One ordered lane; a failed append only loses that diagnostic line.
    traceLane = traceLane.then(() => appendFile(file, `${message}\n`)).catch(() => undefined);
  };
  let requested = 0;
  let rolesChanged = true;
  let logged = false;
  let running: Promise<void> | null = null;
  let disposed = false;
  let unsubscribe: (() => void) | null = null;
  const refresh = (): Promise<void> => {
    requested += 1;
    if (running) return running;
    running = (async () => {
      try {
        while (!disposed) {
          const target = requested;
          const readRoles = rolesChanged;
          rolesChanged = false;
          try {
            // Role records carry cover images, so unrelated changes never read them.
            if (readRoles) {
              presentation.observeRolePages(await input.core.invoke({ type: "rolePageProjectionsList" }));
            }
            const settings = await input.core.invoke({ type: "gameBrowserSettingsGet" });
            const before = presentation.effectsForDocumentStart();
            presentation.observeGameBrowserSettings(settings);
            const after = presentation.effectsForDocumentStart();
            if (!logged || after !== before) input.log?.(after);
            logged = true;
          } catch {
            // The next state change retries; the cached projection stays valid.
            rolesChanged ||= readRoles;
          }
          if (target === requested) break;
        }
      } finally {
        running = null;
      }
    })();
    return running;
  };
  return Object.freeze({
    presentation,
    bootstrapPort: Object.freeze<ChromiumRuntimeBootstrapPresentationPort>({
      attachSurfaces: (registry) => { surfaces = registry; }
    }),
    pageContents: (roleId: string, generation: number) => surfaces?.activePageContents(roleId, generation) ?? null,
    start: () => {
      if (!unsubscribe && !disposed) {
        input.ipcMain.on(CHROMIUM_ROLE_GAME_EFFECTS_SYNC_CHANNEL, onSync);
        if (input.traceFile) input.ipcMain.on(CHROMIUM_ROLE_GAME_EFFECTS_TRACE_CHANNEL, onTrace);
        unsubscribe = input.core.subscribeCoreEvents((event) => {
          if (event.type === "macroStatuses") presentation.observeMacroStatuses(event.statuses);
          if (event.type !== "stateChanged") return;
          rolesChanged ||= event.changedCollections.includes("roles");
          void refresh();
        });
      }
      return refresh();
    },
    dispose: () => {
      disposed = true;
      unsubscribe?.();
      unsubscribe = null;
      input.ipcMain.removeListener(CHROMIUM_ROLE_GAME_EFFECTS_SYNC_CHANNEL, onSync);
      input.ipcMain.removeListener(CHROMIUM_ROLE_GAME_EFFECTS_TRACE_CHANNEL, onTrace);
    }
  });
}
