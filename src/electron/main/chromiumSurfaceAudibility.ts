import type {
  ChromiumRoleSurfaceEventMap,
  ChromiumRoleSurfaceWebContentsPort
} from "./chromiumRoleSurfacePorts";

/** EventBound: Chromium reports when a surface starts or stops sounding; destroying it ends its sound. */
export function observeChromiumSurfaceAudibility(
  contents: ChromiumRoleSurfaceWebContentsPort,
  onAudibleChange: ((audible: boolean) => void) | undefined
): void {
  if (!onAudibleChange) return;
  let audible = false;
  const publish = (next: boolean): void => {
    if (next === audible) return;
    audible = next;
    onAudibleChange(next);
  };
  const changed: ChromiumRoleSurfaceEventMap["audio-state-changed"] = (event) =>
    publish(event.audible);
  const destroyed = (): void => {
    contents.removeListener("audio-state-changed", changed);
    contents.removeListener("destroyed", destroyed);
    publish(false);
  };
  contents.on("audio-state-changed", changed);
  contents.on("destroyed", destroyed);
}
