import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { isAbsolute, join } from "node:path";

import { app, BaseWindow, BrowserWindow, screen, session, WebContentsView } from "electron";

import { ChromiumExtensionPageWindows } from "../src/electron/main/chromiumExtensionPageWindows";
import { RionChromeExtensions } from
  "../third_party/electron-chrome-extensions/src/browser/rion";
import type { CompatibilityReadyRecord } from
  "../third_party/electron-chrome-extensions/src/browser/api/compatibility";

const root = process.env.RION_EXTENSION_COMPAT_PROBE_DIR;
const preloadPath = process.env.RION_EXTENSION_COMPAT_PRELOAD;
const signingKeyPath = process.env.RION_EXTENSION_COMPAT_SIGNING_KEY;
const workerType = process.env.RION_EXTENSION_COMPAT_WORKER_TYPE ?? "classic";
if (
  !root || !preloadPath || !signingKeyPath ||
  !isAbsolute(root) || !isAbsolute(preloadPath) || !isAbsolute(signingKeyPath)
) {
  throw new Error("The compatibility probe requires absolute isolated paths.");
}
app.setPath("userData", join(root, "app"));
// The close/reopen probe intentionally passes through zero native windows.
// Only the explicit completion/failure below may terminate this process.
app.on("window-all-closed", () => undefined);

function withDeadline<Value>(promise: Promise<Value>): Promise<Value> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Extension compatibility probe deadline exceeded.")), 20_000);
    promise.then((value) => {
      clearTimeout(timer);
      resolve(value);
    }, reject);
  });
}

void app.whenReady().then(async () => {
  const extensionPath = join(root, "compat-extension");
  mkdirSync(extensionPath, { recursive: true });
  const { publicKey } = JSON.parse(readFileSync(
    signingKeyPath,
    "utf8"
  ));
  writeFileSync(join(extensionPath, "manifest.json"), JSON.stringify({
    action: { default_popup: "popup.html" },
    options_ui: { page: "options.html" },
    background: { service_worker: "background.js", ...(workerType === "module" ? { type: "module" } : {}) },
    content_scripts: [{
      js: ["content.js"],
      matches: ["http://127.0.0.1/*"],
      run_at: "document_end"
    }],
    declarative_net_request: { rule_resources: [
      { enabled: true, id: "probe", path: "rules.json" },
      { enabled: false, id: "disabled", path: "rules.json" }
    ] },
    host_permissions: ["http://127.0.0.1/*"],
    key: publicKey,
    manifest_version: 3,
    name: "Rion extension compatibility probe",
    permissions: ["contextMenus", "declarativeNetRequest", "notifications", "offscreen", "storage", "webNavigation"],
    optional_permissions: ["management"],
    version: "1.0.0"
  }));
  writeFileSync(join(extensionPath, "rules.json"), JSON.stringify([{
    action: { type: "block" },
    condition: { resourceTypes: ["xmlhttprequest"], urlFilter: "||blocked.invalid^" },
    id: 1,
    priority: 1
  }]));
  writeFileSync(join(extensionPath, "offscreen.html"), "<!doctype html><title>probe</title>");
  writeFileSync(join(extensionPath, "popup.html"),
    "<!doctype html><style>body{margin:0;width:320px;height:210px}</style><script src=popup.js></script>");
  writeFileSync(join(extensionPath, "popup.js"), `
    void (async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const worker = await chrome.runtime.sendMessage({ popup: true });
      await chrome.storage.local.set({ popup: 'seen' });
      console.log('RION_EXTENSION_POPUP_REPLY=' + JSON.stringify({ tabId: tab?.id, worker }));
    })().catch(error => console.log('RION_EXTENSION_POPUP_REPLY=' + JSON.stringify({ error: String(error) })));
  `);
  writeFileSync(join(extensionPath, "options.html"), "<!doctype html><title>options</title><script src=options.js></script>");
  writeFileSync(join(extensionPath, "options.js"), `
    chrome.storage.local.get('popup').then(({ popup }) => console.log('RION_EXTENSION_OPTIONS_REPLY=' + popup));
  `);
  const topLevelListeners = `
    (self.browser || self.chrome).permissions.onRemoved.addListener(() => undefined);
    (self.browser || self.chrome).permissions.onAdded.addListener(() => undefined);
    (self.browser || self.chrome).commands.onCommand.addListener(() => undefined);
    (self.browser || self.chrome).alarms.onAlarm.addListener(() => undefined);
  `;
  writeFileSync(join(extensionPath, "dependency.js"), topLevelListeners);
  writeFileSync(join(extensionPath, "background.js"), `
    ${workerType === "module" ? "import './dependency.js';" : "importScripts('dependency.js');"}
    ${topLevelListeners}
    const removed = () => undefined;
    chrome.permissions.onRemoved.addListener(removed);
    chrome.webNavigation.onCompleted.addListener(() => undefined);
    const parentEvents = [];
    chrome.tabs.onAttached.addListener((tabId, detail) => parentEvents.push({ type: 'attached', tabId, ...detail }));
    chrome.tabs.onDetached.addListener((tabId, detail) => parentEvents.push({ type: 'detached', tabId, ...detail }));
    chrome.runtime.onMessage.addListener((message, _sender, reply) => {
      if (message.popup) { reply('worker ready'); return; }
      if (message.options) {
        chrome.runtime.openOptionsPage().then(() => reply('opened'), error => reply(String(error)));
        return true;
      }
      void (async () => {
        await chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS' });
        await chrome.storage.session.set({ probe: 'ready' });
        const stored = await chrome.storage.session.get('probe');
        const managementBefore = await chrome.permissions.contains({ permissions: ['management'] });
        const managementGranted = await chrome.permissions.request({ permissions: ['management'] });
        const managementAfter = await chrome.permissions.contains({ permissions: ['management'] });
        const self = await chrome.management.getSelf();
        let managementListDenied = false;
        try {
          await chrome.management.getAll();
        } catch {
          managementListDenied = true;
        }
        const menuId = chrome.contextMenus.create({ id: 'probe-menu', title: 'Probe menu' });
        const duplicateMenuDenied = await new Promise(resolve => {
          chrome.contextMenus.create({ id: 'probe-menu', title: 'Duplicate' }, () => resolve(Boolean(chrome.runtime.lastError)));
        });
        const unavailableTab = await new Promise(resolve => {
          chrome.tabs.create({ url: 'https://example.invalid/' }, result => resolve({
            resultMissing: result === undefined, error: chrome.runtime.lastError?.message
          }));
        });
        const lastErrorCleared = chrome.runtime.lastError === undefined;
        const missingMenu = await new Promise(resolve => {
          chrome.contextMenus.update('missing-menu', { title: 'Missing' }, () => resolve(chrome.runtime.lastError?.message));
        });
        await chrome.contextMenus.update('probe-menu', { title: 'Updated probe menu' });
        await chrome.contextMenus.remove('probe-menu');
        await chrome.contextMenus.removeAll();
        const permissionLevel = await chrome.notifications.getPermissionLevel();
        const tabs = await chrome.tabs.query({ active: true });
        const currentWindowTabs = await chrome.tabs.getAllInWindow();
        const enabledRulesets = await chrome.declarativeNetRequest.getEnabledRulesets();
        await chrome.offscreen.createDocument({
          url: 'offscreen.html', reasons: ['DOM_PARSER'], justification: 'compatibility probe'
        });
        const offscreenCreated = await chrome.offscreen.hasDocument();
        await chrome.offscreen.closeDocument();
        reply({
          menuId, duplicateMenuDenied, unavailableTab, lastErrorCleared, missingMenu,
          managementBefore, managementGranted, managementAfter, managementListDenied,
          managementSelf: self.id === chrome.runtime.id,
          enabledRulesets,
          notificationApi: typeof permissionLevel === 'string',
          offscreenCreated,
          permissionsOnRemoved: chrome.permissions.onRemoved.hasListener(removed),
          sessionStorage: stored.probe,
          tabCount: tabs.length,
          tabId: tabs[0]?.id,
          tabWindowId: tabs[0]?.windowId,
          currentWindowTabIds: currentWindowTabs.map(tab => tab.id),
          parentEvents,
          webNavigation: typeof chrome.webNavigation.onCompleted.addListener === 'function'
        });
      })().catch(error => reply({ error: String(error) }));
      return true;
    });
  `);
  writeFileSync(join(extensionPath, "content.js"), `
    chrome.runtime.sendMessage({ probe: true }, async reply => {
      if (reply) reply.contentSessionStorage = (await chrome.storage.session.get('probe')).probe;
      console.log('RION_EXTENSION_COMPAT_REPLY=' + JSON.stringify(reply ?? {
        error: chrome.runtime.lastError?.message
      }));
    });
  `);

  const rolePath = join(root, "role");
  mkdirSync(rolePath, { recursive: true });
  const nativeSession = session.fromPath(rolePath, { cache: false });
  let resolveReady!: (record: CompatibilityReadyRecord) => void;
  const ready = new Promise<CompatibilityReadyRecord>((resolve) => { resolveReady = resolve; });
  const pageConsole = { popup: "", options: "" };
  const pages = new Set<BrowserWindow>();
  let pageReply: (() => void) | null = null;
  const pageWindows = new ChromiumExtensionPageWindows({
    createWindow: (options) => {
      const page = new BrowserWindow(options);
      pages.add(page);
      page.once("closed", () => { pages.delete(page); });
      page.webContents.on("console-message", ({ message }) => {
        const [, kind, value] = /^RION_EXTENSION_(POPUP|OPTIONS)_REPLY=(.*)$/u.exec(message) ?? [];
        if (!kind) return;
        pageConsole[kind === "POPUP" ? "popup" : "options"] = value;
        pageReply?.();
      });
      return page;
    },
    onError: (error) => { throw error; },
    openExternal: async () => { throw new Error("The probe never opens the default browser."); },
    pointer: () => ({ x: 200, y: 200 }),
    workArea: (point) => screen.getDisplayNearestPoint(point).workArea
  });
  const host = new RionChromeExtensions({
    license: "GPL-3.0",
    openExtensionPage: ({ extension, opener, url }) =>
      pageWindows.request(nativeSession, { extensionId: extension.id, opener, url }),
    onCompatibilityReady: (_extensionId, record) => resolveReady(record),
    preloadPath,
    requestPermissions: async () => false,
    session: nativeSession
  });
  const window = new BaseWindow({ show: false });
  const view = new WebContentsView({ webPreferences: {
    contextIsolation: true, nodeIntegration: false, sandbox: true, session: nativeSession
  } });
  window.contentView.addChildView(view);
  host.addTab(view.webContents, window);
  const nextResponse = () => new Promise<Record<string, unknown>>((resolveResponse) => {
    const listener = (event: Electron.Event<Electron.WebContentsConsoleMessageEventParams>) => {
      if (event.message.startsWith("RION_EXTENSION_COMPAT_REPLY=")) {
        view.webContents.removeListener("console-message", listener);
        resolveResponse(JSON.parse(event.message.slice("RION_EXTENSION_COMPAT_REPLY=".length)));
      }
    };
    view.webContents.on("console-message", listener);
  });
  const response = nextResponse();
  const server = createServer((_request, output) => output.end("<!doctype html><body>probe</body>"));
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const extension = await nativeSession.extensions.loadExtension(extensionPath, { allowFileAccess: false });
  const receipt = await withDeadline(ready);
  assert.equal(receipt.staticRulesetStatus, "enabled");
  assert(receipt.availableApis.includes("permissions"));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Compatibility probe server missing.");
  await view.webContents.loadURL(`http://127.0.0.1:${address.port}/`);
  const result = await withDeadline(response);
  assert.deepEqual(result, {
    menuId: "probe-menu", duplicateMenuDenied: true,
    contentSessionStorage: "ready",
    unavailableTab: { resultMissing: true, error: 'RION_EXTENSION_API_UNAVAILABLE:tabs.create' },
    lastErrorCleared: true,
    missingMenu: 'RION_CONTEXT_MENU_NOT_FOUND',
    managementBefore: false,
    managementGranted: false,
    managementAfter: false,
    managementListDenied: true,
    managementSelf: true,
    enabledRulesets: ["probe"],
    notificationApi: true,
    offscreenCreated: true,
    permissionsOnRemoved: true,
    sessionStorage: "ready",
    tabCount: 1,
    tabId: view.webContents.id,
    tabWindowId: window.id,
    currentWindowTabIds: [view.webContents.id],
    parentEvents: [],
    webNavigation: true
  });
  const action = host.inspectAction(extension, view.webContents);
  assert.deepEqual(action, { enabled: true, popupUrl: `${extension.url}popup.html` });
  const target = {
    extensionId: extension.id, extensionName: extension.name, roleName: "Probe", session: nativeSession,
    url: action!.popupUrl!
  };
  const popupReply = new Promise<void>((resolveReply) => { pageReply = resolveReply; });
  await withDeadline(pageWindows.openPopup(target, window));
  await withDeadline(popupReply);
  assert.deepEqual(JSON.parse(pageConsole.popup), { tabId: view.webContents.id, worker: "worker ready" });
  const [popup] = pages;
  assert.equal(popup.isVisible(), true);
  assert.deepEqual(popup.getContentSize(), [320, 210]);
  // A person opened the extension, so its worker may answer with one page.
  const optionsReply = new Promise<void>((resolveReply) => { pageReply = resolveReply; });
  assert.equal(await popup.webContents.executeJavaScript(
    "chrome.runtime.sendMessage({ options: true })"), "opened");
  await withDeadline(optionsReply);
  assert.equal(pageConsole.options, "seen");
  const options = [...pages].find((page) => page !== popup)!;
  assert.equal(options.webContents.getURL(), `${extension.url}options.html`);
  assert.equal(options.getParentWindow()?.id, window.id);
  assert.match(options.getTitle(), / — /u, "The page must not replace the window title");
  assert.match(await options.webContents.executeJavaScript(
    "chrome.runtime.sendMessage({ options: true })"), /RION_EXTENSION_API_UNAVAILABLE:runtime.openOptionsPage/u);
  pageWindows.closeSession(nativeSession);
  assert.equal(pages.size, 0);
  const destination = new BaseWindow({ show: false });
  const sourceWindowId = window.id;
  window.contentView.removeChildView(view);
  destination.contentView.addChildView(view);
  host.moveTab(view.webContents, window, destination);
  window.destroy();
  const movedResponse = nextResponse();
  await view.webContents.loadURL(`http://127.0.0.1:${address.port}/moved`);
  const moved = await withDeadline(movedResponse);
  assert.deepEqual(moved, { ...result, tabWindowId: destination.id, parentEvents: [
    { type: 'detached', tabId: view.webContents.id, oldWindowId: sourceWindowId, oldPosition: -1 },
    { type: 'attached', tabId: view.webContents.id, newWindowId: destination.id, newPosition: -1 }
  ] });
  host.removeTab(view.webContents);
  view.webContents.close();
  destination.destroy();
  const reopenedWindow = new BaseWindow({ show: false });
  const reopenedView = new WebContentsView({ webPreferences: {
    contextIsolation: true, nodeIntegration: false, sandbox: true, session: nativeSession
  } });
  reopenedWindow.contentView.addChildView(reopenedView);
  host.addTab(reopenedView.webContents, reopenedWindow);
  const reopenedResponse = new Promise<Record<string, unknown>>(resolveResponse => {
    reopenedView.webContents.on("console-message", event => {
      if (event.message.startsWith("RION_EXTENSION_COMPAT_REPLY="))
        resolveResponse(JSON.parse(event.message.slice("RION_EXTENSION_COMPAT_REPLY=".length)));
    });
  });
  await reopenedView.webContents.loadURL(`http://127.0.0.1:${address.port}/reopened`);
  const reopened = await withDeadline(reopenedResponse);
  assert.deepEqual(reopened, { ...moved, tabId: reopenedView.webContents.id,
    tabWindowId: reopenedWindow.id, currentWindowTabIds: [reopenedView.webContents.id] });
  nativeSession.extensions.removeExtension(extension.id);
  host.removeTab(reopenedView.webContents);
  reopenedView.webContents.close();
  reopenedWindow.destroy();
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  console.log(`RION_EXTENSION_COMPAT_PROBE=${JSON.stringify({
    workerType,
    electron: process.versions.electron,
    extensionId: extension.id,
    platform: process.platform,
    result,
    moved,
    reopened
  })}`);
  app.quit();
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
