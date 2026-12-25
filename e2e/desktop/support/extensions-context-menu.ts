import { $, browser, expect } from '@wdio/globals';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { electronDesktopE2eProbe } from './electron-driver';
import { clickMacosVisibleRoleControl } from './macos-appkit-ui';
import { readVisibleElectronCanvasPoint, withRolePageTarget } from './electron-role-surface';
import { actOnVisibleNativeMenu } from './visible-native-menu';

const LABEL = 'Rion generic extension menu';

export async function verifyGenericExtensionContextMenu(input: {
  roleId: string; windowId: string; url: string; main: string;
}): Promise<void> {
  const directory = join(process.env.RION_STUDIO_E2E_ARTIFACT_DIR!, 'context-menu-fixture');
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'manifest.json'), JSON.stringify({
    manifest_version: 3, name: 'Generic context menu fixture', version: '1.0',
    background: { service_worker: 'background.js' },
    permissions: ['contextMenus', 'storage', 'scripting', 'tabs'],
    host_permissions: [`${new URL(input.url).origin}/*`]
  }));
  await writeFile(join(directory, 'background.js'), `
    chrome.contextMenus.onClicked.addListener((info, tab) => {
      void chrome.storage.local.set({ clicked: { menuItemId: info.menuItemId, frameId: info.frameId, tabId: tab.id } });
    });
    void (async () => {
      await chrome.contextMenus.removeAll();
      await new Promise(resolve => chrome.contextMenus.create({ id: 'generic-menu', title: ${JSON.stringify(LABEL)}, contexts: ['all'] }, resolve));
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) if (tab.url === ${JSON.stringify(input.url)}) {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      }
    })();
  `);
  await writeFile(join(directory, 'content.js'), `
    document.body.dataset.extensionMenuReady = 'true';
    chrome.storage.onChanged.addListener(changes => {
      if (changes.clicked) document.body.dataset.extensionMenuClick = JSON.stringify(changes.clicked.newValue);
    });
  `);
  // Deterministic precondition only: the production host already belongs to the
  // visibly opened Role. The primary actions below are real native menu input.
  const fixture = await browser.electron.execute(async (electron, url, path) => {
    const matches = electron.webContents.getAllWebContents().filter(w => w.getURL() === url);
    if (matches.length !== 1) throw new Error('Exact fixture Role content missing');
    const content = matches[0];
    const extension = await content.session.extensions.loadExtension(path);
    return { contentId: content.id, extensionId: extension.id };
  }, input.url, directory);
  try {
    await browser.waitUntil(async () => browser.electron.execute(async (electron, id) => {
      return electron.webContents.fromId(id)?.executeJavaScript("document.body.dataset.extensionMenuReady === 'true'");
    }, fixture.contentId), { timeout: 45_000, timeoutMsg: 'Generic context menu fixture did not initialize' });
    const probe = await electronDesktopE2eProbe();
    for (const cancel of [true, false]) {
    if (probe.platform === 'macos') {
      const point = await readVisibleElectronCanvasPoint(input.url, input.main);
      await clickMacosVisibleRoleControl(input.windowId, input.roleId, point, 'role', 'right');
    } else {
      await withRolePageTarget(input.url, input.main, async () => { await $('body').click({ button: 2 }); }, false);
    }
    await actOnVisibleNativeMenu({ cancel, label: LABEL, platform: probe.platform, processId: probe.processId });
    await browser.switchToWindow(input.main);
    if (cancel) {
      expect(await browser.electron.execute(async (electron, id) =>
        electron.webContents.fromId(id)?.executeJavaScript('document.body.dataset.extensionMenuClick ?? null'), fixture.contentId)).toBeNull();
    }
    }
    let clicked: { menuItemId: string; frameId: number; tabId: number } | null = null;
    await browser.waitUntil(async () => {
      clicked = await browser.electron.execute(async (electron, id) => {
        return electron.webContents.fromId(id)?.executeJavaScript('JSON.parse(document.body.dataset.extensionMenuClick || "null")');
      }, fixture.contentId);
      return clicked !== null;
    }, { timeout: 10_000, timeoutMsg: 'Native menu click was not delivered to the extension worker' });
    expect(clicked).toEqual({ menuItemId: 'generic-menu', frameId: 0, tabId: fixture.contentId });
  } finally {
    await browser.electron.execute(async (electron, id, extensionId) => {
      const content = electron.webContents.fromId(id);
      if (!content) return;
      const native = content.session.extensions;
      await new Promise<void>(resolve => {
        const listener = (_event: unknown, extension: { id: string }) => {
          if (extension.id !== extensionId) return;
          native.removeListener('extension-unloaded', listener); resolve();
        };
        native.on('extension-unloaded', listener); native.removeExtension(extensionId);
      });
    }, fixture.contentId, fixture.extensionId);
  }
}
