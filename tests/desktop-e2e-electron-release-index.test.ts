import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { refuseElectronReleaseIndexDownload } from "../e2e/desktop/support/electron-release-index";

const releaseIndex = "https://electronjs.org/headers/index.json";

afterEach(() => vi.unstubAllGlobals());

it("refuses only the Electron release index and leaves every journey request alone", async () => {
  const response = new Response("fixture");
  const request = vi.fn(async () => response);
  vi.stubGlobal("fetch", request);
  refuseElectronReleaseIndexDownload();

  await expect(fetch(releaseIndex)).rejects.toThrow("resolves Chromium from the installed Electron");
  await expect(fetch(new Request(releaseIndex))).rejects.toThrow("installed Electron");
  expect(request).not.toHaveBeenCalled();

  const init = { method: "POST" };
  await expect(fetch("http://127.0.0.1:4100/api/gate", init)).resolves.toBe(response);
  expect(request).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:4100/api/gate", init);
});

it("still targets the request and the offline path of the installed Electron service", async () => {
  const service = await readFile(
    resolve("node_modules/@wdio/electron-service/dist/esm/index.js"), "utf8"
  );
  const resolver = service.slice(
    service.indexOf("const getChromiumVersion = async"),
    service.indexOf("const FULL_CHROMIUM_VERSION")
  );
  expect(resolver).toContain(`await fetch('${releaseIndex}')`);
  expect(resolver.slice(resolver.indexOf("catch (e)"))).toContain("return fullVersions[electronVersion]");
  expect(service).toContain("chromiumVersion = await probeChromiumVersion(appBinaryPath)");
});
