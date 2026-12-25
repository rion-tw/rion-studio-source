const ELECTRON_RELEASE_INDEX = "https://electronjs.org/headers/index.json";

/**
 * `@wdio/electron-service` downloads the complete Electron release index before
 * every phase, only to map the Electron version under test to its Chromium.
 * Refusing that one request selects its offline path: the installed version map,
 * then the Electron binary's own answer when the binary is newer than the map.
 */
export function refuseElectronReleaseIndexDownload(): void {
  const request = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return url === ELECTRON_RELEASE_INDEX
      ? Promise.reject(new Error("The desktop E2E resolves Chromium from the installed Electron"))
      : request(input, init);
  };
}
