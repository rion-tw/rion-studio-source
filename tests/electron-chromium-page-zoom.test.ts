import { describe, expect, it } from "vitest";
import type { ChromiumRoleSessionPort } from "../src/electron/main/chromiumRoleSessionRegistry";
import { ChromiumPageZoom } from "../src/electron/main/chromiumZoomFactor";
import { FakeWebContents, FakeWebContentsView, harness } from
  "./helpers/chromiumRoleSurfaceRegistryHarness";

// Electron 45 ignores page zoom while the main frame has no live renderer, and
// a commit to another host starts from that host's own zoom level.
class ZoomingContents extends FakeWebContents {
  committedHost: string | null = null;
  crashed = false;
  isCrashed = () => this.crashed;

  override setZoomFactor(factor: number): void {
    if (this.committedHost !== null && !this.crashed) super.setZoomFactor(factor);
  }

  commit(url: string): void {
    this.#land(url);
    this.emit("did-navigate", {}, url, 200, "OK");
  }

  commitErrorPage(url: string): void {
    this.#land("https://chromewebdata/");
    this.emit("did-fail-provisional-load", {}, -105, "ERR_NAME_NOT_RESOLVED", url, true, 1, 1);
  }

  #land(url: string): void {
    this.currentUrl = url;
    this.crashed = false;
    const host = new URL(url).host;
    if (host !== this.committedHost) this.currentZoomFactor = 1;
    this.committedHost = host;
  }
}

class ZoomingView extends FakeWebContentsView {
  override readonly ownedWebContents: ZoomingContents;

  constructor(session: ChromiumRoleSessionPort) {
    super(session);
    this.ownedWebContents = new ZoomingContents(session);
  }
}

function subject() {
  const created = harness(undefined, (session) => new ZoomingView(session));
  const contents = () => created.views[0]!.webContents as ZoomingContents;
  return { ...created, contents };
}

async function active() {
  const created = subject();
  const creation = created.registry.create(created.input());
  created.contents().commit("https://game.test/launch");
  created.contents().finish("https://game.test/launch");
  await creation;
  return created;
}

describe("Chromium page zoom target", () => {
  it("keeps the previous target when a live document refuses a factor", () => {
    const contents = { zoom: 1.2, getZoomFactor: () => contents.zoom, setZoomFactor: () => undefined };
    const zoom = new ChromiumPageZoom(contents, 1.2);
    expect(zoom.documentCommitted()).toBe(true);
    expect(zoom.set(1.5)).toBe(false);
    expect(zoom.target).toBe(1.2);
  });

  it("accepts a Core zoom for a loading Role and projects it at the first commit", async () => {
    const created = subject();
    const creation = created.registry.create(created.input("role-1", { zoomFactor: 1.25 }));
    expect(created.registry.readProjection("role-1", 1).zoomFactor).toBe(1.25);
    created.registry.setZoomFactor("role-1", 1, 1.5);
    expect(created.registry.readProjection("role-1", 1).zoomFactor).toBe(1.5);
    expect(created.contents().currentZoomFactor).toBe(1);
    created.contents().commit("https://game.test/launch");
    expect(created.contents().currentZoomFactor).toBe(1.5);
    created.contents().finish("https://game.test/launch");
    await creation;
  });

  it("restores a Role's zoom after it navigates to another host or an error page", async () => {
    const { contents, registry } = await active();
    contents().commit("https://login.publisher.test/session");
    expect(contents().currentZoomFactor).toBe(1.25);
    contents().commitErrorPage("https://offline.test/");
    expect(registry.readProjection("role-1", 1).zoomFactor).toBe(1.25);
    registry.setZoomFactor("role-1", 1, 2);
    contents().commit("https://game.test/launch");
    expect(registry.readProjection("role-1", 1).zoomFactor).toBe(2);
  });

  it("holds a zoom committed while the renderer is gone until the page reloads", async () => {
    const { contents, registry } = await active();
    contents().crashed = true;
    registry.setZoomFactor("role-1", 1, 0.8);
    expect(registry.readProjection("role-1", 1).zoomFactor).toBe(0.8);
    contents().commit("https://game.test/launch");
    expect(contents().currentZoomFactor).toBe(0.8);
  });

  it("mutes a Role while its first document is still loading", async () => {
    const created = subject();
    const creation = created.registry.create(created.input());
    created.registry.setAudioMuted("role-1", 1, true);
    expect(created.registry.audioMuted("role-1", 1)).toBe(true);
    created.contents().commit("https://game.test/launch");
    created.contents().finish("https://game.test/launch");
    await creation;
  });
});
