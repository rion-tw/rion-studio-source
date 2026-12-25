import type {
  CoreEffectRequest,
  EmbeddedLaunchTargetRecord,
  EmbeddedRoleViewEffectRecord,
  EmbeddedWebSurfaceLoadEffectRecord
} from "../../shared/generated";
import { workspaceWebLaunchUrl } from "../../shared/workspaceStartPage";
import { RionBridgeError } from "../ipc/errors";
import type {
  ChromiumRuntimeTabRecord,
  ChromiumRuntimeWindowRecord
} from "./chromiumRuntimeAppKitProjection";
import type { ChromiumRuntimeSurfacePort } from "./chromiumRuntimeEffectPorts";
import type { ChromiumRuntimeHostPort } from "./chromiumRuntimeHostPorts";
import { effectiveChromiumRuntimeZoomFactor } from "./chromiumRuntimeWindowZoomController";

export function runtimeError(code: string, message: string): RionBridgeError {
  return new RionBridgeError({ code, message });
}

export function nextChromiumSurfaceGeneration(generations: Map<string, number>, id: string, web = false): number {
  const generation = (generations.get(id) ?? 0) + 1;
  if (!Number.isSafeInteger(generation)) throw runtimeError(
    web ? "ELECTRON_GLOBAL_WEB_GENERATION_EXHAUSTED" : "ELECTRON_CHROMIUM_GENERATION_EXHAUSTED",
    web ? "The native global Web surface generation is exhausted." : "The native role-surface generation is exhausted.");
  generations.set(id, generation);
  return generation;
}

interface ChromiumRuntimeSurfaceState {
  readonly audioMuted: boolean;
  readonly zoomFactor: number;
}

export function chromiumRuntimeSurfaceState(
  tab: ChromiumRuntimeTabRecord,
  surface: Readonly<{ zoomFactor: number }>,
  window: ChromiumRuntimeWindowRecord
): ChromiumRuntimeSurfaceState {
  return Object.freeze({
    audioMuted: tab.audioMuted,
    zoomFactor: effectiveChromiumRuntimeZoomFactor(
      surface.zoomFactor, window.windowZoomFactor ?? 1)
  });
}

/** Applies a tab mute or window zoom that Core committed after surface creation. */
export function followChromiumRuntimeSurfaceState(
  port: Pick<ChromiumRuntimeSurfacePort, "setAudioMuted" | "setZoomFactor">,
  id: string,
  generation: number,
  created: ChromiumRuntimeSurfaceState,
  current: ChromiumRuntimeSurfaceState
): void {
  if (current.audioMuted !== created.audioMuted) port.setAudioMuted(id, generation, current.audioMuted);
  if (current.zoomFactor !== created.zoomFactor) port.setZoomFactor(id, generation, current.zoomFactor);
}

export function requireIdentifier(value: string, field: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value !== value.trim() ||
    [...value].some((character) => character.codePointAt(0)! <= 0x1f)
  ) {
    throw runtimeError(
      "ELECTRON_CHROMIUM_RUNTIME_ID_INVALID",
      `Core supplied an invalid ${field} identity.`
    );
  }
  return value;
}

export function requireAppTarget(effect: CoreEffectRequest): void {
  if (effect.target.kind !== "app") {
    throw runtimeError(
      "ELECTRON_CHROMIUM_RUNTIME_TARGET_INVALID",
      "A runtime topology effect must target the Electron application actor."
    );
  }
}

export function targetMatchesCurrentHost(
  target: EmbeddedLaunchTargetRecord,
  host: ChromiumRuntimeHostPort
): boolean {
  const projection = host.readProjection();
  const stagedInitial = target.presentation !== "normal" &&
    host.readPendingInitialPresentation?.() === target.presentation &&
    projection.presentation === "normal" && !projection.visible && !projection.focused;
  return target.windowId === host.logicalWindowId &&
    target.displayId === projection.displayId &&
    (target.presentation === projection.presentation || stagedInitial) &&
    target.bounds.x === projection.bounds.x &&
    target.bounds.y === projection.bounds.y &&
    target.bounds.width === projection.bounds.width &&
    target.bounds.height === projection.bounds.height;
}

export function expectedEngineIsChromium(engine: string): boolean {
  return engine === "chromium";
}

function sameNormalizedRect(
  left: EmbeddedRoleViewEffectRecord["rect"],
  right: EmbeddedRoleViewEffectRecord["rect"]
): boolean {
  return left.x === right.x && left.y === right.y &&
    left.width === right.width && left.height === right.height;
}

export function validateWebSurfaceDescriptor(
  tab: ChromiumRuntimeTabRecord,
  descriptor: EmbeddedWebSurfaceLoadEffectRecord,
  seenSurfaces: Set<string>,
  seenSlots: Set<string>
): void {
  const surfaceId = requireIdentifier(descriptor.surfaceId, "global Web surface");
  const slotId = requireIdentifier(descriptor.slotId, "global Web slot");
  if (
    seenSurfaces.has(surfaceId) || seenSlots.has(slotId) ||
    !expectedEngineIsChromium(descriptor.resolvedEngine)
  ) {
    throw runtimeError(
      "ELECTRON_GLOBAL_WEB_EFFECT_INVALID",
      "Core supplied duplicate Web identities or a non-Chromium Web engine."
    );
  }
  seenSurfaces.add(surfaceId);
  seenSlots.add(slotId);
  const view = tab.webViews.get(surfaceId);
  const slot = tab.specification.slots.find((candidate) =>
    candidate.slotId === slotId && candidate.role.id === surfaceId
  );
  if (
    !view?.web || !slot?.web ||
    view.role.id !== surfaceId || slot.role.id !== surfaceId ||
    descriptor.url !== workspaceWebLaunchUrl(view.web.lastUrl) ||
    descriptor.url !== workspaceWebLaunchUrl(slot.web.lastUrl) ||
    view.role.launchUrl !== descriptor.url ||
    slot.role.launchUrl !== descriptor.url ||
    descriptor.zoomFactor !== view.zoomFactor ||
    descriptor.zoomFactor !== slot.zoomFactor ||
    view.zoomMode !== slot.zoomMode ||
    !sameNormalizedRect(view.rect, slot.rect) ||
    !Number.isFinite(descriptor.zoomFactor) ||
    descriptor.zoomFactor < 0.25 || descriptor.zoomFactor > 5 ||
    !expectedEngineIsChromium(view.resolvedEngine)
  ) {
    throw runtimeError(
      "ELECTRON_GLOBAL_WEB_EFFECT_INVALID",
      "The Web effect does not match its exact tab slot, view, URL, zoom, and engine."
    );
  }
}

export function sortedSnapshot<Value extends {
  roleId?: string;
  surfaceId?: string;
  windowId?: string;
}>(
  values: Value[]
): Value[] {
  return values.sort((left, right) =>
    (left.roleId ?? left.surfaceId ?? left.windowId ?? "").localeCompare(
      right.roleId ?? right.surfaceId ?? right.windowId ?? ""
    )
  );
}
