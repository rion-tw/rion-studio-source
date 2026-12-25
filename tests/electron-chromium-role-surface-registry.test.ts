import { describe, expect, it, vi } from "vitest";
import { CHROMIUM_ROLE_OVERLAY_WORLD_ID } from "../src/electron/ipc/chromiumRoleOverlayProtocol";
import { CHROMIUM_ROLE_FONTS_REFRESH_CHANNEL } from "../src/electron/ipc/chromiumRoleFontsProtocol";
import type { ChromiumPopupOwnerLifecyclePort } from "../src/electron/main/chromiumPopupPorts";
import { controlledPromise, FakeWebContents, FakeWebContentsView, FakeParent, fakeSession, rolePaths,
  harness, preventableEvent, fakeNativeAttachments } from "./helpers/chromiumRoleSurfaceRegistryHarness";

describe("Electron Chromium role-surface registry", () => {
  it("does not publish a native attachment that closes before acknowledgement", async () => {
    const attachment = controlledPromise<void>();
    const native = fakeNativeAttachments(async () => undefined);
    native.attach = async input => {
      await attachment.promise;
      if (!input.isCancelled()) input.attach();
    };
    const subject = harness(undefined, undefined, native);
    const onAttached = vi.fn();
    const creation = subject.registry.create(subject.input("role-1", { onAttached }));
    const rejected = expect(creation).rejects.toThrow();
    const closing = subject.registry.closeRole("role-1", 1);
    subject.views[0]!.webContents.destroy();
    attachment.resolve();
    await closing; await rejected;
    expect(onAttached).not.toHaveBeenCalled();
    expect(subject.views[0]!.webContents.loadedUrls).toEqual([]);
  });

  it("publishes attachment before navigation and allows presentation without early keyboard focus", async () => {
    const navigation = controlledPromise<void>();
    const subject = harness(undefined, session => {
      const view = new FakeWebContentsView(session);
      view.webContents.loadResult = navigation.promise;
      return view;
    });
    const attached = controlledPromise<void>();
    const onAttached = vi.fn(() => attached.resolve());
    const opening = subject.registry.create(subject.input("role-1", { onAttached }));
    await attached.promise;
    subject.registry.setVisible("role-1", 1, false);
    subject.registry.setBounds("role-1", 1, { x: 0, y: 0, width: 500, height: 400 });
    expect(subject.registry.readProjection("role-1", 1).visible).toBe(false);
    expect(() => subject.registry.focusVisible("role-1", 1)).toThrow();
    navigation.resolve();
    subject.views[0]!.webContents.finish("https://game.test/launch");
    await opening;
    expect(onAttached).toHaveBeenCalledTimes(1);
    expect(subject.registry.readProjection("role-1", 1).visible).toBe(false);
    expect(subject.views[0]!.webContents.focus).not.toHaveBeenCalled();
    const closing = subject.registry.closeRole("role-1", 1);
    subject.views[0]!.webContents.destroy();
    await closing;
    expect(() => subject.registry.setVisible("role-1", 1, true)).toThrow();
  });

  it("hands focus only to an active visible generation", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    contents.finish("https://game.test/launch");
    await creation;
    expect(() => subject.registry.focusVisible("role-1", 2)).toThrow();
    subject.registry.setVisible("role-1", 1, false);
    expect(() => subject.registry.focusVisible("role-1", 1)).toThrow();
    expect(contents.focus).not.toHaveBeenCalled();
    subject.registry.setVisible("role-1", 1, true);
    subject.registry.focusVisible("role-1", 1);
    expect(contents.focus).toHaveBeenCalledOnce();
  });

  it.each([
    ["darwin", { control: false, meta: true }],
    ["win32", { control: true, meta: false }]
  ] as const)(
    "intercepts the exact %s managed-page Quick Access chord before page delivery",
    async (platform, modifiers) => {
      const request = vi.fn();
      const onError = vi.fn();
      const subject = harness(
        undefined,
        undefined,
        null,
        { platform, request, onError }
      );
      const creation = subject.registry.create(subject.input());
      const contents = subject.views[0].webContents;
      contents.finish("https://game.test/launch");
      await creation;

      const keyDown = preventableEvent();
      contents.emit("before-input-event", keyDown, {
        alt: false,
        code: "KeyK",
        ...modifiers,
        isAutoRepeat: false,
        key: "k",
        shift: false,
        type: "keyDown"
      });
      const keyUp = preventableEvent();
      contents.emit("before-input-event", keyUp, {
        alt: false,
        code: "KeyK",
        ...modifiers,
        isAutoRepeat: false,
        key: "k",
        shift: false,
        type: "keyUp"
      });
      const repeated = preventableEvent();
      contents.emit("before-input-event", repeated, {
        alt: false,
        code: "KeyK",
        ...modifiers,
        isAutoRepeat: true,
        key: "k",
        shift: false,
        type: "keyDown"
      });
      const wrongChord = preventableEvent();
      contents.emit("before-input-event", wrongChord, {
        alt: false,
        code: "KeyK",
        control: !modifiers.control,
        meta: !modifiers.meta,
        isAutoRepeat: false,
        key: "k",
        shift: false,
        type: "keyDown"
      });

      expect(keyDown.preventDefault).toHaveBeenCalledOnce();
      expect(keyUp.preventDefault).toHaveBeenCalledOnce();
      expect(repeated.preventDefault).toHaveBeenCalledOnce();
      expect(wrongChord.preventDefault).not.toHaveBeenCalled();
      expect(request).toHaveBeenCalledOnce();
      expect(request).toHaveBeenCalledWith("tab-1");
      expect(onError).not.toHaveBeenCalled();
    }
  );

  it.each(["win32", "darwin"] as const)("preserves plain and Ctrl function-key input on %s", async platform => {
    const request = vi.fn();
    const subject = harness(undefined, undefined, null, { platform, request, onError: vi.fn() });
    const creating = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    contents.finish("https://game.test/launch");
    await creating;
    for (let number = 1; number <= 24; number++) {
      for (const control of [false, true]) for (const type of ["keyDown", "keyUp"]) {
        const event = preventableEvent();
        contents.emit("before-input-event", event, { alt: false, code: `F${number}`, control,
          isAutoRepeat: false, key: `F${number}`, meta: false, shift: false, type });
        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(true);
      }
    }
    expect(request).not.toHaveBeenCalled();
    contents.emit("before-input-event", preventableEvent(), { alt: false, code: "Tab", control: true,
      isAutoRepeat: false, key: "Tab", meta: false, shift: false, type: "keyDown" });
    expect(contents.setIgnoreMenuShortcuts).toHaveBeenLastCalledWith(false);
  });

  it("creates one secure WebContentsView and settles only from did-finish-load", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const view = subject.views[0];
    let result: unknown;
    void creation.then((value) => { result = value; });

    await Promise.resolve();
    expect(result).toBeUndefined();
    expect(view.webContents.loadedUrls).toEqual(["https://game.test/launch"]);
    expect(subject.parent.added).toEqual([view]);
    expect(view.bounds).toEqual([{ x: 8, y: 12, width: 1280, height: 720 }]);
    expect(view.visibility).toEqual([true]);
    expect(view.webContents.zoomFactors).toEqual([]);
    expect(subject.preferences[0]).toMatchObject({
      session: subject.sessionStates[0].session,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      devTools: false
    });

    view.webContents.finish("https://game.test/launch");
    await expect(creation).resolves.toEqual({
      roleId: "role-1",
      generation: 1,
      parentId: 1,
      url: "https://game.test/launch"
    });
    expect(Object.isFrozen(await creation)).toBe(true);
  });

  it("publishes initial native-load commitment before resolving the surface", async () => {
    const initialLoadCommitted = vi.fn();
    const nativeAttachments = {
      ...fakeNativeAttachments(async () => undefined),
      initialLoadCommitted
    };
    const subject = harness(undefined, undefined, nativeAttachments);
    const creation = subject.registry.create(subject.input());

    subject.views[0].webContents.finish("https://game.test/launch");

    await expect(creation).resolves.toMatchObject({ roleId: "role-1" });
    expect(initialLoadCommitted).toHaveBeenCalledOnce();
    expect(initialLoadCommitted).toHaveBeenCalledWith(
      "role-1",
      1,
      subject.parent
    );
  });

  it("authorizes only the exact live main frame and its Chromium frame token", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;

    const openingIdentity = subject.registry.authorizeOverlayFrame(
      contents,
      contents.mainFrame,
      "frame-token-1"
    );
    expect(openingIdentity).toEqual({
      roleId: "role-1",
      generation: 1,
      frame: contents.mainFrame,
      frameToken: "frame-token-1",
      documentInstanceId: expect.stringMatching(/^[0-9a-f-]{36}$/u)
    });
    expect(openingIdentity.documentInstanceId).not.toBe(openingIdentity.frameToken);
    expect(() => subject.registry.authorizeOverlayFrame(
      contents,
      { frameToken: "frame-token-1" },
      "frame-token-1"
    )).toThrowError(expect.objectContaining({
      code: "ELECTRON_ROLE_OVERLAY_FRAME_UNAUTHORIZED"
    }));
    expect(() => subject.registry.authorizeOverlayFrame(
      contents,
      contents.mainFrame,
      "forged-token"
    )).toThrowError(expect.objectContaining({
      code: "ELECTRON_ROLE_OVERLAY_FRAME_UNAUTHORIZED"
    }));
    expect(subject.registry.currentRolePreloadFrame("role-1", 1).frame)
      .toBe(contents.mainFrame);
    expect(() => subject.registry.currentOverlayFrame("role-1", 1))
      .toThrowError(expect.objectContaining({
        code: "ELECTRON_ROLE_SURFACE_NOT_ACTIVE"
      }));

    contents.finish("https://game.test/launch");
    await creation;
    expect(subject.registry.currentOverlayFrame("role-1", 1).frame)
      .toBe(contents.mainFrame);
    const supersededFrame = contents.mainFrame;
    contents.mainFrame = Object.freeze({ frameToken: "frame-token-2" });
    expect(subject.registry.isSupersededOverlayFrame(
      contents,
      supersededFrame,
      "frame-token-1"
    )).toBe(true);
    expect(subject.registry.isSupersededOverlayFrame(
      {},
      supersededFrame,
      "frame-token-1"
    )).toBe(false);

    const closing = subject.registry.closeRole("role-1", 1);
    expect(subject.registry.isSupersededOverlayFrame(
      contents,
      contents.mainFrame,
      contents.mainFrame.frameToken
    )).toBe(true);
    expect(() => subject.registry.authorizeOverlayFrame(
      contents,
      contents.mainFrame,
      "frame-token-1"
    )).toThrowError(expect.objectContaining({
      code: "ELECTRON_ROLE_OVERLAY_FRAME_UNAUTHORIZED"
    }));
    contents.destroy();
    await closing;
    expect(subject.registry.isSupersededOverlayFrame(
      contents,
      contents.mainFrame,
      contents.mainFrame.frameToken
    )).toBe(true);
  });

  it("resolves trusted clicks from exact live bounds, zoom, frame, and generation", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    contents.finish("https://game.test/launch");
    await creation;
    const frame = subject.registry.currentTrustedInputFrame("role-1", 1);

    expect(subject.registry.resolveInputSurface("role-1")).toEqual({
      roleId: "role-1",
      surfaceGeneration: 1,
      documentInstanceId: frame.documentInstanceId,
      state: "active"
    });
    expect(subject.registry.resolveTrustedInputClick({
      roleId: "role-1",
      action: {
        type: "click",
        anchor: "center",
        unit: "percent",
        x: 10,
        y: -10,
        button: "left"
      }
    }, frame)).toEqual({ clientX: 614, clientY: 230, zoomFactor: 1.25 });
    expect(subject.registry.resolveTrustedInputClick({
      roleId: "role-1",
      action: {
        type: "click",
        anchor: "bottom-right",
        unit: "reference-px",
        x: -125,
        y: -125,
        button: "right"
      }
    }, frame)).toEqual({ clientX: 924, clientY: 476, zoomFactor: 1.25 });

    contents.mainFrame = Object.freeze({ frameToken: "frame-token-2" });
    expect(() => subject.registry.resolveTrustedInputClick({
      roleId: "role-1",
      action: {
        type: "click",
        anchor: null,
        unit: "px",
        x: 1,
        y: 1,
        button: "left"
      }
    }, frame)).toThrowError(expect.objectContaining({
      code: "ELECTRON_ROLE_TRUSTED_INPUT_DOCUMENT_SUPERSEDED"
    }));
  });

  it.each([1, 1.25, 2])(
    "keeps slot-local CSS coordinates canonical at zoom %s",
    async (zoomFactor) => {
      const subject = harness();
      const creation = subject.registry.create(subject.input("role-1", {
        bounds: { x: 73, y: 57, width: 800, height: 600 },
        zoomFactor
      }));
      const contents = subject.views[0].webContents;
      contents.finish("https://game.test/launch");
      await creation;
      const frame = subject.registry.currentTrustedInputFrame("role-1", 1);

      expect(subject.registry.resolveTrustedInputClick({
        roleId: "role-1",
        action: {
          type: "click",
          anchor: null,
          unit: "percent",
          x: 25,
          y: 25,
          button: "left"
        }
      }, frame)).toEqual({
        clientX: Math.round(200 / zoomFactor),
        clientY: Math.round(150 / zoomFactor),
        zoomFactor
      });
    }
  );

  it("submits refresh only into world 1004 with an exact live-frame receipt", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    contents.finish("https://game.test/launch");
    await creation;
    const expected = subject.registry.currentOverlayFrame("role-1", 1);
    const refreshId = "00000000-0000-4000-8000-000000000001";
    contents.isolatedWorldResult = Object.freeze({
      frameToken: expected.frameToken,
      refreshId,
      status: "submitted"
    });

    await expect(subject.registry.executeOverlayRefresh(expected, refreshId))
      .resolves.toEqual({
        roleId: "role-1",
        generation: 1,
        frameToken: "frame-token-1",
        refreshId,
        status: "submitted",
        worldId: CHROMIUM_ROLE_OVERLAY_WORLD_ID
      });
    expect(contents.isolatedWorldExecutions).toHaveLength(1);
    expect(contents.isolatedWorldExecutions[0]).toMatchObject({
      worldId: CHROMIUM_ROLE_OVERLAY_WORLD_ID,
      userGesture: false,
      scripts: [{
        code: expect.stringContaining(`refreshFromNative(refreshId)`),
        url: "rion-studio://chromium-role-overlay-refresh.js"
      }]
    });

    contents.isolatedWorldResult = Object.freeze({
      frameToken: expected.frameToken,
      refreshId,
      status: "applied"
    });
    await expect(subject.registry.executeOverlayRefresh(expected, refreshId))
      .rejects.toMatchObject({
        code: "ELECTRON_ROLE_OVERLAY_REFRESH_SUBMISSION_FAILED"
      });

    contents.mainFrame = Object.freeze({ frameToken: "frame-token-2" });
    await expect(subject.registry.executeOverlayRefresh(expected, refreshId))
      .rejects.toMatchObject({
        code: "ELECTRON_ROLE_OVERLAY_DOCUMENT_SUPERSEDED"
      });
  });

  it("submits a font refresh only to the exact sandboxed main-frame preload", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    contents.finish("https://game.test/launch");
    await creation;
    const expected = subject.registry.currentOverlayFrame("role-1", 1);
    const control = Object.freeze({
      frameToken: expected.frameToken,
      generation: expected.generation,
      refreshId: "00000000-0000-4000-8000-000000000002",
      roleId: expected.roleId
    });

    await expect(subject.registry.submitRoleFontsRefresh(expected, control))
      .resolves.toEqual({ ...control, status: "submitted" });
    expect(contents.sentMessages.at(-1)).toEqual([
      CHROMIUM_ROLE_FONTS_REFRESH_CHANNEL,
      control
    ]);

    contents.mainFrame = Object.freeze({ frameToken: "frame-token-2" });
    await expect(subject.registry.submitRoleFontsRefresh(expected, control))
      .rejects.toMatchObject({
        code: "ELECTRON_ROLE_FONT_DOCUMENT_SUPERSEDED"
      });
    expect(contents.sentMessages).toHaveLength(1);
  });

  it.each([
    ["a 204 No Content response", "https://game.test/ping", null],
    ["a download response", "https://game.test/save.bin", null],
    ["a redirect cancelled by the navigation policy", "https://game.test/out", "file:///tmp/x"],
    ["an external-scheme link", "mailto:support@game.test", null],
    ["an app link", "discord://invite/game", null]
  ])("keeps the live document identity when %s never commits", async (_case, url, redirect) => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    contents.finish("https://game.test/launch");
    await creation;
    const overlayEvents: unknown[] = [];
    const navigationEvents: unknown[] = [];
    subject.registry.subscribeOverlayLifecycle((event) => overlayEvents.push(event));
    subject.registry.subscribeNavigationLifecycle((event) => {
      navigationEvents.push(event);
    });
    const before = subject.registry.authorizeOverlayFrame(
      contents, contents.mainFrame, "frame-token-1"
    );

    contents.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: false,
      url
    });
    if (redirect) {
      const cancellation = preventableEvent();
      contents.emit("will-redirect", cancellation, redirect, false, true, 1, 1);
      expect(cancellation.preventDefault).toHaveBeenCalledOnce();
    }
    // Chromium ends such a navigation with did-stop-loading and no commit or
    // failure event; the page that started it is still the live document.

    expect(overlayEvents).toEqual([]);
    expect(navigationEvents).toEqual(url.startsWith("https:") ? [{
      documentInstanceId: before.documentInstanceId,
      generation: 1,
      navigationSequence: 0,
      roleId: "role-1",
      tabId: "tab-1",
      type: "navigation-started"
    }] : []);
    expect(subject.registry.authorizeOverlayFrame(
      contents, contents.mainFrame, "frame-token-1"
    )).toEqual(before);
    expect(subject.registry.resolveInputSurface("role-1")?.documentInstanceId)
      .toBe(before.documentInstanceId);
    expect(subject.registry.preflightControlledReload("role-1", 1)).toEqual({
      documentInstanceId: before.documentInstanceId,
      navigationSequence: 0,
      roleId: "role-1",
      surfaceGeneration: 1,
      tabId: "tab-1"
    });
  });

  it("supersedes the document only when a new main-frame document commits", async () => {
    const subject = harness();
    const overlayEvents: unknown[] = [];
    const navigationEvents: Array<Readonly<{ type: string }>> = [];
    subject.registry.subscribeOverlayLifecycle((event) => overlayEvents.push(event));
    subject.registry.subscribeNavigationLifecycle((event) => {
      navigationEvents.push(event);
    });
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    // The initial load commits while opening; it is not a replacement.
    contents.emit("did-navigate", {}, "https://game.test/launch", 200, "OK");
    contents.finish("https://game.test/launch");
    await creation;
    const first = subject.registry.currentOverlayFrame("role-1", 1);
    contents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
    contents.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false });
    contents.emit("did-fail-provisional-load", {}, -105, "frame", "https://ads.test/", false, 1, 2);
    contents.emit("did-fail-load", {}, -105, "frame", "https://ads.test/", false, 1, 2);
    expect(overlayEvents).toEqual([]);
    expect(navigationEvents).toEqual([]);

    contents.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: false,
      url: "https://game.test/next"
    });
    // Chromium has not installed the speculative document yet, so its preload
    // is refused as superseded instead of being admitted as the old document.
    const speculative = Object.freeze({ frameToken: "frame-token-2" });
    expect(subject.registry.isSupersededOverlayFrame(contents, speculative, "frame-token-2"))
      .toBe(true);
    expect(subject.registry.currentOverlayFrame("role-1", 1)).toEqual(first);
    contents.mainFrame = speculative;
    contents.emit("did-navigate", {}, "https://game.test/next", 200, "OK");
    const second = subject.registry.authorizeOverlayFrame(
      contents, speculative, "frame-token-2"
    );
    expect(second.documentInstanceId).not.toBe(first.documentInstanceId);
    expect(subject.registry.isSupersededOverlayFrame(contents, first.frame, "frame-token-1"))
      .toBe(true);
    expect(overlayEvents).toEqual([
      { roleId: "role-1", generation: 1, reason: "document-superseded" }
    ]);
    expect(navigationEvents.map((event) => event.type))
      .toEqual(["navigation-started", "document-started"]);
    expect(navigationEvents[1]).toEqual({
      generation: 1,
      navigationSequence: 1,
      previousDocumentInstanceId: first.documentInstanceId,
      roleId: "role-1",
      tabId: "tab-1",
      type: "document-started"
    });

    // A committed error page replaces the document once, not once per event.
    contents.mainFrame = Object.freeze({ frameToken: "frame-token-3" });
    contents.emit("did-fail-provisional-load", {}, -105, "offline", "https://game.test/x", true, 1, 1);
    contents.emit("did-fail-load", {}, -105, "offline", "https://game.test/x", true, 1, 1);
    const third = subject.registry.currentOverlayFrame("role-1", 1);
    expect(third.documentInstanceId).not.toBe(second.documentInstanceId);
    expect(overlayEvents).toHaveLength(2);
    expect(navigationEvents.map((event) => event.type)).toEqual([
      "navigation-started", "document-started", "document-started", "page-failed"
    ]);

    const close = subject.registry.closeRole("role-1", 1);
    contents.destroy();
    await close;
    contents.emit("did-navigate", {}, "https://game.test/late", 200, "OK");
    expect(overlayEvents).toEqual([
      { roleId: "role-1", generation: 1, reason: "document-superseded" },
      { roleId: "role-1", generation: 1, reason: "document-superseded" },
      { roleId: "role-1", generation: 1, reason: "surface-retired" }
    ]);
  });

  it.each([
    "",
    "game.test",
    "https:game.test",
    " file:///tmp/game.html",
    "file:///tmp/game.html",
    "data:text/html,game",
    "javascript:alert(1)",
    "ftp://game.test",
    "https://user:secret@game.test",
    "https://game.test/path with space",
    "https:\\game.test"
  ])("rejects unsafe launch URL %j before allocating a session", (url) => {
    const subject = harness();
    expect(() => subject.registry.create(subject.input("role-1", { url })))
      .toThrowError(expect.objectContaining({
        code: "ELECTRON_ROLE_SURFACE_URL_INVALID"
      }));
    expect(subject.fromPath).not.toHaveBeenCalled();
    expect(subject.views).toHaveLength(0);
  });

  it("denies popups, embedded webviews, and non-HTTP(S) navigation", () => {
    const subject = harness();
    void subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;

    expect(contents.windowOpenHandler?.({ url: "https://popup.test" })).toEqual({
      action: "deny"
    });
    const webview = preventableEvent();
    contents.emit("will-attach-webview", webview);
    expect(webview.preventDefault).toHaveBeenCalledOnce();

    const unsafeNavigation = preventableEvent();
    contents.emit("will-navigate", unsafeNavigation, "file:///tmp/escape");
    expect(unsafeNavigation.preventDefault).toHaveBeenCalledOnce();
    const credentialRedirect = preventableEvent();
    contents.emit("will-redirect", credentialRedirect, "https://u:p@game.test", false, true, 1, 1);
    expect(credentialRedirect.preventDefault).toHaveBeenCalledOnce();
    const safeNavigation = preventableEvent();
    contents.emit("will-navigate", safeNavigation, "https://other-game.test/play");
    expect(safeNavigation.preventDefault).not.toHaveBeenCalled();
  });

  it("ignores subframe failures and reports a sanitized main-frame failure", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    let settled = false;
    void creation.catch(() => { settled = true; });

    contents.emit(
      "did-fail-load",
      {},
      -3,
      "native secret error",
      "https://secret.example/account",
      false,
      1,
      1
    );
    await Promise.resolve();
    expect(settled).toBe(false);

    const rejection = expect(creation).rejects.toMatchObject({
      code: "ELECTRON_ROLE_SURFACE_LOAD_FAILED",
      message: "The Chromium role surface did not finish its main-frame load."
    });
    contents.emit(
      "did-fail-load",
      {},
      -105,
      "native secret error",
      "https://secret.example/account",
      true,
      1,
      1
    );
    await rejection;
  });

  it("fails an initial load that Chromium stops without a finish or failure", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    let settled = false;
    void creation.catch(() => { settled = true; });
    await Promise.resolve();

    // A refused redirect cancels the launch navigation: Electron reports only
    // ERR_ABORTED provisionally (ignored while opening), then stops loading.
    contents.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: false,
      url: "https://game.test/launch"
    });
    const cancellation = preventableEvent();
    contents.emit("will-redirect", cancellation, "file:///tmp/escape", false, true, 1, 1);
    expect(cancellation.preventDefault).toHaveBeenCalledOnce();
    contents.emit("did-fail-provisional-load", {}, -3, "aborted", "https://game.test/launch", true, 1, 1);
    await Promise.resolve();
    expect(settled).toBe(false);

    const rejection = expect(creation).rejects.toMatchObject({
      code: "ELECTRON_ROLE_SURFACE_LOAD_FAILED"
    });
    contents.emit("did-stop-loading");
    await rejection;
    // A late finish cannot resurrect the failed opening generation.
    contents.finish("https://game.test/launch");
    expect(subject.registry.resolveInputSurface("role-1")).toBeNull();
  });

  it("settles from did-finish-load before the trailing did-stop-loading", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    await Promise.resolve();

    contents.finish("https://game.test/launch");
    contents.emit("did-stop-loading");
    await expect(creation).resolves.toMatchObject({
      roleId: "role-1",
      url: "https://game.test/launch"
    });
  });

  it("reports one active main-frame failure per navigation after initial load", async () => {
    const report = vi.fn();
    const subject = harness(undefined, undefined, null, null, { report });
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    contents.finish("https://game.test/launch");
    await creation;
    expect(contents.listeners.get("did-finish-load")?.size).toBe(1);
    expect(contents.listeners.get("did-fail-load")?.size).toBe(1);

    contents.emit(
      "did-fail-load", {}, -105, "subframe failed",
      "https://game.test/frame", false, 1, 2
    );
    contents.emit(
      "did-fail-load", {}, -3, "navigation aborted",
      "https://game.test/next", true, 1, 1
    );
    expect(report).not.toHaveBeenCalled();

    contents.emit(
      "did-fail-load", {}, -105, "name not resolved",
      "https://game.test/next", true, 1, 1
    );
    contents.emit(
      "did-fail-load", {}, -105, "duplicate native event",
      "https://game.test/next", true, 1, 1
    );
    expect(report).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledWith({
      errorCode: -105,
      roleId: "role-1",
      surfaceGeneration: 1,
      tabId: "tab-1",
      validatedUrl: "https://game.test/next"
    });

    // A start that never commits leaves the same document and its one report.
    contents.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: false,
      url: "https://game.test/ping"
    });
    contents.emit(
      "did-fail-load", {}, -105, "same document again",
      "https://game.test/next", true, 1, 1
    );
    expect(report).toHaveBeenCalledOnce();
    contents.emit("did-navigate", {}, "https://game.test/retry", 200, "OK");
    contents.emit(
      "did-fail-load", {}, -106, "connection failed",
      "https://game.test/retry", true, 1, 1
    );
    expect(report).toHaveBeenCalledTimes(2);
  });

  it("reports a gone page process once and page health changes only while the page lives", async () => {
    const report = vi.fn();
    const reportPageHealth = vi.fn();
    const subject = harness(undefined, undefined, null, null, { report, reportPageHealth });
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    contents.finish("https://game.test/launch");
    await creation;

    contents.emit("unresponsive");
    contents.emit("responsive");
    expect(reportPageHealth.mock.calls.map(([change]) => change)).toEqual([
      { roleId: "role-1", surfaceGeneration: 1, tabId: "tab-1", unresponsive: true },
      { roleId: "role-1", surfaceGeneration: 1, tabId: "tab-1", unresponsive: false }
    ]);

    contents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 5 });
    contents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 5 });
    expect(report).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledWith(expect.objectContaining({
      reason: "surface.process-gone", roleId: "role-1", surfaceGeneration: 1, tabId: "tab-1"
    }));
  });

  it("reports an exact active main-frame network failure without waiting for did-fail-load", async () => {
    const report = vi.fn();
    const subject = harness(undefined, undefined, null, null, { report });
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    contents.finish("https://game.test/launch");
    await creation;
    contents.emit("did-fail-provisional-load", {}, -105, "subframe", "https://game.test/frame", false, 1, 1);
    const unrelated = new FakeWebContents(contents.session);
    unrelated.emit("did-fail-provisional-load", {}, -105, "wrong owner", "https://game.test/wrong-owner", true, 1, 1);
    expect(report).not.toHaveBeenCalled();

    contents.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: false
    });
    contents.emit("did-fail-provisional-load", {}, -105, "offline", "https://game.test/offline", true, 1, 1);
    contents.emit(
      "did-fail-load", {}, -105, "duplicate native failure",
      "https://game.test/offline", true, 1, 1
    );

    expect(report).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledWith({
      errorCode: -105,
      roleId: "role-1",
      surfaceGeneration: 1,
      tabId: "tab-1",
      validatedUrl: "https://game.test/offline"
    });
  });

  it("keeps controlled reload event-bound and fences only new popup admission", async () => {
    const requestOpen = vi.fn();
    const popups: ChromiumPopupOwnerLifecyclePort = {
      handleWindowOpen: (...arguments_) => {
        requestOpen(...arguments_);
        return { action: "deny" };
      },
      didCreateWindow: vi.fn(),
      retireOwner: async () => undefined,
      retireOwnerPopupsForMove: async () => undefined
    };
    const subject = harness(
      undefined,
      undefined,
      null,
      null,
      null,
      popups
    );
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    contents.finish("https://game.test/launch");
    await creation;
    const events: unknown[] = [];
    subject.registry.subscribeNavigationLifecycle((event) => {
      events.push(event);
      return event.type === "page-failed";
    });

    const preparation = subject.registry.acquireControlledReloadFence(
      subject.registry.preflightControlledReload("role-1", 1),
      "reload-1"
    );
    expect(preparation).toEqual({
      documentInstanceId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      navigationSequence: 0,
      roleId: "role-1",
      surfaceGeneration: 1,
      tabId: "tab-1"
    });
    contents.windowOpenHandler?.({
      url: "https://popup.test/blocked",
      disposition: "foreground-tab",
      frameName: "_blank"
    });
    expect(requestOpen).not.toHaveBeenCalled();

    subject.registry.submitControlledReload(preparation, "reload-1");
    expect(contents.reloadCount).toBe(1);
    contents.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: false,
      url: "https://game.test/launch"
    });
    contents.mainFrame = Object.freeze({ frameToken: "frame-token-2" });
    contents.emit("did-navigate", {}, "https://game.test/launch", 200, "OK");
    contents.finish("https://game.test/launch");
    expect(events).toHaveLength(3);
    expect(events[0]).toEqual({
        documentInstanceId: preparation.documentInstanceId,
        generation: 1,
        navigationSequence: 0,
        roleId: "role-1",
        tabId: "tab-1",
        type: "navigation-started"
      });
    expect(events[1]).toEqual({
        generation: 1,
        navigationSequence: 1,
        previousDocumentInstanceId: preparation.documentInstanceId,
        roleId: "role-1",
        tabId: "tab-1",
        type: "document-started"
      });
    expect(events[2]).toEqual({
        documentInstanceId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        generation: 1,
        navigationSequence: 1,
        roleId: "role-1",
        tabId: "tab-1",
        type: "page-finished",
        validatedUrl: "https://game.test/launch"
      });
    const replacementDocument = (events[2] as {
      documentInstanceId: string;
    }).documentInstanceId;
    expect(replacementDocument).not.toBe(preparation.documentInstanceId);
    expect(subject.registry.releaseControlledReloadFence(
      "role-1",
      1,
      "reload-1",
      replacementDocument
    )).toBe(true);
    const admittedDetails = {
      url: "https://popup.test/admitted",
      disposition: "foreground-tab",
      frameName: "_blank"
    };
    contents.windowOpenHandler?.(admittedDetails);
    expect(requestOpen).toHaveBeenCalledOnce();
    expect(requestOpen).toHaveBeenCalledWith(expect.objectContaining({
      ownerKind: "role",
      ownerId: "role-1"
    }), admittedDetails);
  });

  it("tears down the active failure listener with the exact surface", async () => {
    const report = vi.fn();
    const subject = harness(undefined, undefined, null, null, { report });
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    contents.finish("https://game.test/launch");
    await creation;

    const close = subject.registry.closeRole("role-1", 1);
    contents.destroy();
    await close;
    expect(contents.listeners.get("did-fail-load")?.size ?? 0).toBe(0);
    expect(subject.sessionStates[0]?.onErrorOccurred).not.toHaveBeenCalled();
    expect(contents.listeners.get("did-fail-provisional-load")?.size ?? 0).toBe(0);
    contents.emit(
      "did-fail-load", {}, -105, "late failure",
      "https://game.test/late", true, 1, 1
    );
    expect(report).not.toHaveBeenCalled();
  });

  it("fails closed on role, parent, and generation ownership conflicts", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    subject.views[0].webContents.finish("https://game.test/launch");
    await creation;

    expect(() => subject.registry.create(subject.input())).toThrowError(
      expect.objectContaining({ code: "ELECTRON_ROLE_SURFACE_OWNERSHIP_CONFLICT" })
    );
    expect(subject.fromPath).toHaveBeenCalledOnce();
    expect(() => subject.registry.setVisible("role-1", 2, false)).toThrowError(
      expect.objectContaining({ code: "ELECTRON_ROLE_SURFACE_STALE_GENERATION" })
    );

    const conflictingParent = new FakeParent(1);
    expect(() => subject.registry.create(subject.input("role-2", {
      rolePaths: rolePaths("role-2"),
      parent: conflictingParent
    }))).toThrowError(expect.objectContaining({
      code: "ELECTRON_ROLE_SURFACE_PARENT_CONFLICT"
    }));

    const deadParent = new FakeParent(2);
    deadParent.destroyed = true;
    expect(() => subject.registry.create(subject.input("role-2", {
      rolePaths: rolePaths("role-2"),
      parent: deadParent
    }))).toThrowError(expect.objectContaining({
      code: "ELECTRON_ROLE_SURFACE_PARENT_INVALID"
    }));
  });

  it("rejects a native WebContentsView alias without reattaching or destroying it", async () => {
    let sharedView: FakeWebContentsView | undefined;
    const subject = harness(
      () => fakeSession(),
      (session) => sharedView ??= new FakeWebContentsView(session)
    );
    const first = subject.registry.create(subject.input("role-1"));
    subject.views[0].webContents.finish("https://game.test/one");
    await first;

    await expect(subject.registry.create(subject.input("role-2", {
      rolePaths: rolePaths("role-2"),
      generation: 2
    }))).rejects.toMatchObject({ code: "ELECTRON_ROLE_SURFACE_CREATE_CLEANUP_INDETERMINATE" });
    expect(subject.views[1]).toBe(subject.views[0]);
    expect(subject.parent.added).toEqual([subject.views[0]]);
    expect(subject.views[0].webContents.closeOptions).toHaveLength(0);
    expect(subject.registry.activeCount).toBe(1);
    expect(subject.sessionRegistry.activeCount).toBe(2);
    expect(subject.registry.wasRetired("role-2", 2)).toBe(false);
    await expect(subject.registry.closeRole("role-2", 2)).resolves.toBe(false);
    expect(subject.creationFailures).toHaveBeenCalledWith({
      roleId: "role-2", tabId: "tab-1", generation: 2,
      phase: "native-alias", cleanupOutcome: "indeterminate",
      errorCode: "ELECTRON_ROLE_SURFACE_NATIVE_ALIAS"
    });
  });

  it("destroys an unattached session-mismatched view before releasing storage", async () => {
    const foreignSession = fakeSession().session;
    const subject = harness(
      () => fakeSession(),
      () => new FakeWebContentsView(foreignSession)
    );
    const creation = subject.registry.create(subject.input());
    const view = subject.views[0];
    const rejection = expect(creation).rejects.toMatchObject({
      code: "ELECTRON_ROLE_SURFACE_SESSION_MISMATCH"
    });

    expect(view.webContents.closeOptions).toEqual([{ waitForBeforeUnload: false }]);
    expect(subject.parent.added).toHaveLength(0);
    expect(subject.sessionStates[0].flushStorageData).not.toHaveBeenCalled();
    view.webContents.destroy();
    await rejection;
    expect(subject.sessionStates[0].flushStorageData).toHaveBeenCalledOnce();
    expect(subject.sessionRegistry.activeCount).toBe(0);
  });

  it.each(["darwin", "win32"] as const)(
    "certifies a failed view construction before admitting another generation on %s",
    async platform => {
      const subject = harness(() => fakeSession(), () => {
        throw new Error("injected native construction failure");
      }, null, null, null, null, {}, platform);
      await expect(subject.registry.create(subject.input())).rejects.toMatchObject({
        code: "ELECTRON_ROLE_SURFACE_CREATE_FAILED"
      });
      expect(subject.registry.wasRetired("role-1", 1)).toBe(true);
      expect(subject.sessionRegistry.activeCount).toBe(0);
      await expect(subject.registry.closeRole("role-1", 1)).resolves.toBe(false);
      expect(subject.creationFailures).toHaveBeenCalledWith({
        roleId: "role-1", tabId: "tab-1", generation: 1,
        phase: "view-construction", cleanupOutcome: "confirmed",
        errorCode: "ELECTRON_ROLE_SURFACE_CREATE_FAILED"
      });
    }
  );

  it.each(["darwin", "win32"] as const)(
    "retires failed view %s",
    async platform => {
      for (const phase of ["transparency", "initial-configuration"] as const) {
        const subject = harness(() => fakeSession(), session => {
          const view = new FakeWebContentsView(session);
          if (phase === "transparency") {
            view.setBackgroundColor.mockImplementationOnce(() => { throw new Error("background failed"); });
          } else {
            vi.spyOn(view, "setBounds").mockImplementationOnce(() => { throw new Error("bounds failed"); });
          }
          return view;
        }, null, null, null, null, {}, platform);
        const creation = subject.registry.create(subject.input());
        const rejected = expect(creation).rejects.toMatchObject({
          code: "ELECTRON_ROLE_SURFACE_CREATE_FAILED"
        });
        const contents = subject.views[0]!.webContents;
        expect(contents.closeOptions).toEqual([{ waitForBeforeUnload: false }]);
        expect(subject.registry.wasRetired("role-1", 1)).toBe(false);
        expect(subject.sessionStates[0]!.flushStorageData).not.toHaveBeenCalled();
        expect(subject.creationFailures).toHaveBeenCalledWith({
          roleId: "role-1", tabId: "tab-1", generation: 1, phase,
          ...(phase === "initial-configuration" ? { configurationStep: "bounds-set" } : {}),
          cleanupOutcome: "pending", errorCode: "ELECTRON_ROLE_SURFACE_CREATE_FAILED"
        });
        const duplicateClose = subject.registry.closeRole("role-1", 1);
        contents.destroy();
        await rejected;
        await expect(duplicateClose).resolves.toBe(true);
        contents.emit("destroyed");
        expect(subject.registry.wasRetired("role-1", 1)).toBe(true);
        expect(subject.sessionRegistry.activeCount).toBe(0);
        await expect(subject.registry.closeRole("role-1", 1)).resolves.toBe(false);
        expect(subject.creationFailures).toHaveBeenCalledWith({
          roleId: "role-1", tabId: "tab-1", generation: 1, phase,
          ...(phase === "initial-configuration" ? { configurationStep: "bounds-set" } : {}),
          cleanupOutcome: "confirmed", errorCode: "ELECTRON_ROLE_SURFACE_CREATE_FAILED"
        });
      }
    }
  );

  it.each(["darwin", "win32"] as const)(
    "keeps failed creation quarantined until session release is confirmed on %s",
    async platform => {
      const flushCookies = vi.fn().mockRejectedValueOnce(new Error("flush unknown"))
        .mockResolvedValueOnce(undefined);
      const subject = harness(() => fakeSession(flushCookies), () => {
        throw new Error("injected native construction failure");
      }, null, null, null, null, {}, platform);
      await expect(subject.registry.create(subject.input())).rejects.toMatchObject({
        code: "ELECTRON_ROLE_SURFACE_CREATE_CLEANUP_INDETERMINATE"
      });
      expect(subject.registry.wasRetired("role-1", 1)).toBe(false);
      expect(subject.creationFailures).toHaveBeenCalledWith({
        roleId: "role-1", tabId: "tab-1", generation: 1,
        phase: "view-construction", cleanupOutcome: "indeterminate",
        errorCode: "ELECTRON_ROLE_SURFACE_CREATE_FAILED"
      });
      expect(() => subject.registry.create(subject.input("role-1", {
        generation: 2
      }))).toThrowError(expect.objectContaining({
        code: "ELECTRON_ROLE_SURFACE_OWNERSHIP_CONFLICT"
      }));
      await expect(subject.registry.closeRole("role-1", 1)).resolves.toBe(true);
      expect(subject.registry.wasRetired("role-1", 1)).toBe(true);
      expect(flushCookies).toHaveBeenCalledTimes(2);
    }
  );

  it.each(["darwin", "win32"] as const)(
    "keeps a failed view owner when close throws until a late destroyed event on %s",
    async platform => {
      const subject = harness(() => fakeSession(), session => {
        const view = new FakeWebContentsView(session);
        view.setBackgroundColor.mockImplementationOnce(() => { throw new Error("injected"); });
        vi.spyOn(view.webContents, "close").mockImplementationOnce(() => {
          throw new Error("native close unknown");
        });
        return view;
      }, null, null, null, null, {}, platform);
      await expect(subject.registry.create(subject.input())).rejects.toMatchObject({
        code: "ELECTRON_ROLE_SURFACE_CREATE_CLEANUP_INDETERMINATE"
      });
      expect(subject.registry.wasRetired("role-1", 1)).toBe(false);
      expect(subject.sessionStates[0]!.flushStorageData).not.toHaveBeenCalled();
      expect(subject.creationFailures).toHaveBeenCalledWith({
        roleId: "role-1", tabId: "tab-1", generation: 1,
        phase: "transparency", cleanupOutcome: "indeterminate",
        errorCode: "ELECTRON_ROLE_SURFACE_CREATE_FAILED"
      });
      subject.views[0]!.webContents.destroy();
      await expect(subject.registry.closeRole("role-1", 1)).resolves.toBe(true);
      expect(subject.registry.wasRetired("role-1", 1)).toBe(true);
      expect(subject.sessionRegistry.activeCount).toBe(0);
    }
  );

  it("completes detach when the native parent window was already destroyed", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const view = subject.views[0];
    view.webContents.finish("https://game.test/launch");
    await creation;

    // The host window is torn down first, so Electron already released every
    // child view. A failed detach here would quarantine the record and make
    // ELECTRON_ROLE_SURFACE_OWNERSHIP_CONFLICT permanent for this role.
    subject.parent.destroyed = true;
    subject.parent.failRemove = true;
    const close = subject.registry.closeRole("role-1", 1);
    view.webContents.destroy();
    await expect(close).resolves.not.toThrow();
    expect(subject.parent.removed).toHaveLength(0);

    const replacement = new FakeParent(2);
    const relaunch = subject.registry.create(
      subject.input("role-1", { generation: 2, parent: replacement })
    );
    subject.views[1].webContents.finish("https://game.test/launch");
    await expect(relaunch).resolves.toBeDefined();
    expect(replacement.added).toHaveLength(1);
  });

  it("updates bounds, visibility, audio, and zoom only for the active generation", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const view = subject.views[0];
    view.webContents.finish("https://game.test/launch");
    await creation;

    subject.registry.setBounds("role-1", 1, { x: -5, y: 20, width: 640, height: 480 });
    subject.registry.setVisible("role-1", 1, false);
    subject.registry.setAudioMuted("role-1", 1, true);
    subject.registry.setZoomFactor("role-1", 1, 2);
    view.webContents.currentAudible = true;
    expect(view.bounds.at(-1)).toEqual({ x: -5, y: 20, width: 640, height: 480 });
    expect(view.visibility.at(-1)).toBe(false);
    expect(subject.registry.audioMuted("role-1", 1)).toBe(true);
    expect(subject.registry.isCurrentlyAudible("role-1", 1)).toBe(true);
    expect(view.webContents.audioMutedValues).toEqual([false, true]);
    expect(view.webContents.zoomFactors.at(-1)).toBe(2);
    expect(() => subject.registry.setAudioMuted("role-1", 2, false)).toThrowError(
      expect.objectContaining({ code: "ELECTRON_ROLE_SURFACE_STALE_GENERATION" })
    );
    expect(() => subject.registry.setZoomFactor("role-1", 1, 5.1)).toThrowError(
      expect.objectContaining({ code: "ELECTRON_ROLE_SURFACE_ZOOM_INVALID" })
    );
    expect(() => subject.registry.isCurrentlyAudible("role-1", 2)).toThrowError(
      expect.objectContaining({ code: "ELECTRON_ROLE_SURFACE_STALE_GENERATION" })
    );
    const close = subject.registry.closeRole("role-1", 1);
    expect(subject.registry.isCurrentlyAudible("role-1", 1)).toBe(false);
    view.webContents.destroy();
    await close;
  });

  it.each(["darwin", "win32"] as const)("reparents the attached loading surface before its first document completes on %s", async platform => {
    const committed = vi.fn();
    const native = platform === "darwin" ? { ...fakeNativeAttachments(async () => undefined), initialLoadCommitted: committed } : null;
    if (native) {
      const reparent = native.reparent;
      native.reparent = async input => {
        expect(input.isCancelled()).toBe(false);
        await reparent(input);
      };
    }
    const subject = harness(undefined, undefined, native, null, null, null, {}, platform);
    const creation = subject.registry.create(subject.input());
    let settled = false;
    void creation.then(() => { settled = true; });
    await vi.waitFor(() => expect(subject.views[0].webContents.loadedUrls).toHaveLength(1));
    const view = subject.views[0];
    const target = new FakeParent(2);
    await expect(subject.registry.reparentRole("role-1", 2, target)).rejects.toMatchObject({ code: "ELECTRON_ROLE_SURFACE_STALE_GENERATION" });
    await subject.registry.reparentRole("role-1", 1, target);
    expect(settled).toBe(false);
    expect(subject.parent.removed).toEqual([view]);
    expect(target.added).toEqual([view]);
    expect(view.webContents.loadedUrls).toEqual(["https://game.test/launch"]);
    expect(subject.registry.isCurrentlyAudible("role-1", 1)).toBe(false);
    view.webContents.currentAudible = true;
    expect(subject.registry.isCurrentlyAudible("role-1", 1)).toBe(true);
    expect(() => subject.registry.isCurrentlyAudible("role-1", 2)).toThrowError(
      expect.objectContaining({ code: "ELECTRON_ROLE_SURFACE_STALE_GENERATION" })
    );
    view.webContents.finish("https://game.test/launch");
    await expect(creation).resolves.toMatchObject({ parentId: 2, generation: 1 });
    if (native) expect(committed).toHaveBeenCalledWith("role-1", 1, target);
    const close = subject.registry.closeRole("role-1", 1);
    view.webContents.destroy();
    await close;
    expect(target.removed).toEqual([view]);
  });

  it("reparents one exact live generation between native AppKit hosts", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const view = subject.views[0];
    view.webContents.finish("https://game.test/launch");
    await creation;
    const target = new FakeParent(2);

    await subject.registry.reparentRole("role-1", 1, target);

    expect(subject.parent.removed).toEqual([view]);
    expect(target.added).toEqual([view]);
    const close = subject.registry.closeRole("role-1", 1);
    view.webContents.destroy();
    await expect(close).resolves.toBe(true);
    expect(target.removed).toEqual([view]);
  });

  it.each(["opening", "active"])("restores the exact prior parent when target attachment fails while %s", async state => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const view = subject.views[0];
    if (state === "active") {
      view.webContents.finish("https://game.test/launch");
      await creation;
    }
    const target = new FakeParent(2);
    target.failAdd = true;

    await expect(subject.registry.reparentRole("role-1", 1, target))
      .rejects.toEqual(expect.objectContaining({
        code: "ELECTRON_ROLE_SURFACE_REPARENT_FAILED"
      }));
    expect(subject.parent.removed).toEqual([view]);
    expect(subject.parent.added).toEqual([view, view]);
    if (state === "opening") {
      view.webContents.finish("https://game.test/launch");
      await expect(creation).resolves.toMatchObject({ parentId: 1 });
    }
    const close = subject.registry.closeRole("role-1", 1);
    view.webContents.destroy();
    await expect(close).resolves.toBe(true);
    expect(subject.parent.removed).toEqual([view, view]);
  });

  it("waits for AppKit retirement after a spontaneous Chromium destroy", async () => {
    const retirement = controlledPromise<void>();
    const retire = vi.fn(() => retirement.promise);
    const subject = harness(
      () => fakeSession(),
      (session) => new FakeWebContentsView(session),
      fakeNativeAttachments(retire)
    );
    const creation = subject.registry.create(subject.input());
    const view = subject.views[0];
    await vi.waitFor(() => expect(view.webContents.loadedUrls).toHaveLength(1));
    view.webContents.finish("https://game.test/launch");
    await creation;

    view.webContents.destroy();
    const termination = subject.registry.closeRole("role-1", 1);

    expect(retire).toHaveBeenCalledWith("role-1", 1, subject.parent);
    expect(subject.parent.removed).toEqual([]);
    expect(subject.sessionStates[0].flushStorageData).not.toHaveBeenCalled();
    expect(subject.sessionStates[0].flushCookies).not.toHaveBeenCalled();
    expect(subject.registry.activeCount).toBe(1);
    expect(subject.sessionRegistry.activeCount).toBe(1);

    retirement.resolve();
    await expect(termination).resolves.toBe(true);
    expect(subject.parent.removed).toEqual([view]);
    expect(subject.sessionStates[0].flushStorageData).toHaveBeenCalledOnce();
    expect(subject.registry.activeCount).toBe(0);
    expect(subject.sessionRegistry.activeCount).toBe(0);
  });

  it("quarantines a spontaneously destroyed surface when AppKit retirement fails", async () => {
    const retire = vi.fn().mockRejectedValue(new Error("native retire failed"));
    const subject = harness(
      () => fakeSession(),
      (session) => new FakeWebContentsView(session),
      fakeNativeAttachments(retire)
    );
    const creation = subject.registry.create(subject.input());
    const view = subject.views[0];
    await vi.waitFor(() => expect(view.webContents.loadedUrls).toHaveLength(1));
    view.webContents.finish("https://game.test/launch");
    await creation;

    view.webContents.destroy();
    await expect(subject.registry.closeRole("role-1", 1))
      .rejects.toThrow("native retire failed");

    expect(subject.parent.removed).toEqual([]);
    expect(subject.sessionStates[0].flushStorageData).not.toHaveBeenCalled();
    expect(subject.sessionStates[0].flushCookies).not.toHaveBeenCalled();
    expect(subject.registry.activeCount).toBe(1);
    expect(subject.sessionRegistry.activeCount).toBe(1);
    expect(subject.registry.resolveInputSurface("role-1")).toBeNull();
  });

  it("keeps attachment and session ownership quarantined when native removal fails", async () => {
    const retire = vi.fn(async () => undefined);
    const subject = harness(
      () => fakeSession(),
      (session) => new FakeWebContentsView(session),
      fakeNativeAttachments(retire)
    );
    const creation = subject.registry.create(subject.input());
    const view = subject.views[0];
    await vi.waitFor(() => expect(view.webContents.loadedUrls).toHaveLength(1));
    view.webContents.finish("https://game.test/launch");
    await creation;
    subject.parent.failRemove = true;

    await expect(subject.registry.closeRole("role-1", 1)).rejects.toMatchObject({
      code: "ELECTRON_ROLE_SURFACE_NATIVE_DETACH_FAILED"
    });
    expect(retire).toHaveBeenCalledOnce();
    expect(subject.parent.removed).toEqual([]);
    expect(view.webContents.closeOptions).toEqual([]);
    expect(subject.sessionStates[0].flushStorageData).not.toHaveBeenCalled();
    expect(subject.sessionStates[0].flushCookies).not.toHaveBeenCalled();
    expect(subject.registry.activeCount).toBe(1);
    expect(subject.sessionRegistry.activeCount).toBe(1);

    subject.parent.failRemove = false;
    const retry = subject.registry.closeRole("role-1", 1);
    await vi.waitFor(() => expect(view.webContents.closeOptions).toHaveLength(1));
    expect(retire).toHaveBeenCalledOnce();
    expect(subject.parent.removed).toEqual([view]);
    view.webContents.destroy();
    await expect(retry).resolves.toBe(true);
    expect(subject.registry.activeCount).toBe(0);
    expect(subject.sessionRegistry.activeCount).toBe(0);
  });

  it("waits for destroyed and cookie flush, with one concurrent close operation", async () => {
    const cookies = controlledPromise<void>();
    const subject = harness(() => fakeSession(() => cookies.promise));
    const creation = subject.registry.create(subject.input());
    const view = subject.views[0];
    view.webContents.finish("https://game.test/launch");
    await creation;

    const first = subject.registry.closeRole("role-1", 1);
    const second = subject.registry.closeRole("role-1", 1);
    expect(first).toBe(second);
    expect(subject.parent.removed).toEqual([view]);
    expect(view.visibility.at(-1)).toBe(false);
    expect(view.webContents.closeOptions).toEqual([{ waitForBeforeUnload: false }]);
    expect(subject.sessionStates[0].flushStorageData).not.toHaveBeenCalled();

    view.webContents.destroy();
    await Promise.resolve();
    expect(subject.sessionStates[0].flushStorageData).toHaveBeenCalledOnce();
    expect(subject.sessionStates[0].flushCookies).toHaveBeenCalledOnce();
    expect(subject.registry.activeCount).toBe(1);
    cookies.resolve();
    await expect(first).resolves.toBe(true);
    expect(subject.registry.activeCount).toBe(0);
    await expect(subject.registry.closeRole("role-1", 1)).resolves.toBe(false);
  });

  it("retires extension compatibility before closing and destroying WebContents", async () => {
    const order: string[] = [];
    const retireExtensionSurface = vi.fn((_handle, surface, alreadyDestroyed) => {
      expect(alreadyDestroyed).toBe(false);
      expect((surface.contents as FakeWebContents).destroyed).toBe(false);
      order.push("retireExtensionSurface");
    });
    const releaseExtensions = vi.fn(async () => { order.push("releaseExtensions"); });
    const subject = harness(
      undefined, undefined, null, null, null, null,
      {
        prepareExtensions: vi.fn(async () => undefined),
        releaseExtensions,
        retireExtensionSurface
      }
    );
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    contents.finish("https://game.test/launch");
    await creation;
    const originalClose = contents.close.bind(contents);
    contents.close = (options) => {
      order.push("close");
      originalClose(options);
    };

    const close = subject.registry.closeRole("role-1", 1);
    expect(order).toEqual(["retireExtensionSurface", "close"]);
    contents.destroy();
    await close;
    expect(order).toEqual([
      "retireExtensionSurface",
      "close",
      "releaseExtensions"
    ]);
    expect(retireExtensionSurface).toHaveBeenCalledOnce();
    expect(releaseExtensions).toHaveBeenCalledOnce();
  });

  it.each(["darwin", "win32"] as const)("projects only committed extension parent moves on %s", async platform => {
    const reparentExtensionSurface = vi.fn();
    const retireExtensionSurface = vi.fn();
    const subject = harness(undefined, undefined, null, null, null, null,
      { prepareExtensions: vi.fn(async () => undefined), reparentExtensionSurface, retireExtensionSurface }, platform);
    const sourceWindow = { id: 101, isDestroyed: () => false };
    const targetWindow = { id: 102, isDestroyed: () => false };
    Object.assign(subject.parent, { nativeWindow: sourceWindow });
    const creation = subject.registry.create(subject.input());
    const contents = subject.views[0].webContents;
    contents.finish("https://game.test/launch");
    await creation;
    const target = Object.assign(new FakeParent(2), { nativeWindow: targetWindow });
    target.failAdd = true;
    await expect(subject.registry.reparentRole("role-1", 1, target)).rejects.toMatchObject({ code: "ELECTRON_ROLE_SURFACE_REPARENT_FAILED" });
    expect(reparentExtensionSurface).not.toHaveBeenCalled();
    target.failAdd = false;
    await subject.registry.reparentRole("role-1", 1, target);
    const handle = reparentExtensionSurface.mock.calls[0]![0];
    expect(reparentExtensionSurface).toHaveBeenCalledExactlyOnceWith(handle,
      { contents, window: sourceWindow }, { contents, window: targetWindow });
    const close = subject.registry.closeRole("role-1", 1);
    expect(retireExtensionSurface).toHaveBeenCalledExactlyOnceWith(handle, { contents, window: targetWindow }, false);
    contents.destroy();
    await close;
  });

  it("retains the exact contents owner after Electron invalidates the destroyed view getter", async () => {
    const subject = harness();
    const creation = subject.registry.create(subject.input());
    const view = subject.views[0];
    const contents = view.webContents;
    contents.finish("https://game.test/launch");
    await creation;

    const close = subject.registry.closeRole("role-1", 1);
    view.invalidateWebContentsAfterDestroy = true;
    contents.destroy();

    await expect(close).resolves.toBe(true);
    expect([...contents.listeners.values()].every((listeners) => listeners.size === 0))
      .toBe(true);
    expect(subject.registry.activeCount).toBe(0);
  });

  it("reports the sound of its exact contents until they are destroyed", async () => {
    const subject = harness();
    const onAudibleChange = vi.fn();
    const creation = subject.registry.create(subject.input("role-1", { onAudibleChange }));
    const contents = subject.views[0].webContents;
    contents.emit("audio-state-changed", { audible: true });
    contents.finish("https://game.test/launch");
    await creation;
    expect(onAudibleChange.mock.calls).toEqual([[true]]);
    const close = subject.registry.closeRole("role-1", 1);
    contents.destroy();
    await close;
    expect(onAudibleChange.mock.calls).toEqual([[true], [false]]);
  });

  it("allows an exact close retry when the cookie flush fails", async () => {
    const flushCookies = vi.fn()
      .mockRejectedValueOnce(new Error("flush failed"))
      .mockResolvedValueOnce(undefined);
    const subject = harness(() => fakeSession(flushCookies));
    const creation = subject.registry.create(subject.input());
    const view = subject.views[0];
    view.webContents.finish("https://game.test/launch");
    await creation;

    const close = subject.registry.closeRole("role-1", 1);
    view.webContents.destroy();
    await expect(close).rejects.toThrow("flush failed");
    expect(subject.registry.activeCount).toBe(1);
    await expect(subject.registry.closeRole("role-1", 1)).resolves.toBe(true);
    expect(flushCookies).toHaveBeenCalledTimes(2);
    expect(subject.registry.activeCount).toBe(0);
  });

  it("drains every native view before disposing the sole session owner", async () => {
    const subject = harness();
    const first = subject.registry.create(subject.input("role-1"));
    const second = subject.registry.create(subject.input("role-2", {
      rolePaths: rolePaths("role-2"),
      generation: 2
    }));
    subject.views[0].webContents.finish("https://game.test/one");
    subject.views[1].webContents.finish("https://game.test/two");
    await Promise.all([first, second]);

    const dispose = subject.registry.dispose();
    expect(subject.registry.dispose()).toBe(dispose);
    expect(() => subject.registry.create(subject.input("role-3", {
      rolePaths: rolePaths("role-3")
    }))).toThrowError(expect.objectContaining({
      code: "ELECTRON_ROLE_SURFACE_REGISTRY_DRAINING"
    }));
    subject.views[0].webContents.destroy();
    subject.views[1].webContents.destroy();
    await dispose;
    expect(subject.registry.activeCount).toBe(0);
    expect(subject.sessionRegistry.activeCount).toBe(0);
  });
});
