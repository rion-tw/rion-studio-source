import { session as electronSession } from 'electron'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'

import { AlarmsAPI } from './api/alarms'
import { RionActionAPI, type RionExtensionAction } from './api/rion-action'
import { RionContextMenusAPI } from './api/rion-context-menus'
import { CommandsAPI } from './api/commands'
import { CompatibilityAPI, CompatibilityReadyCallback } from './api/compatibility'
import { NotificationsAPI } from './api/notifications'
import { OffscreenAPI } from './api/offscreen'
import { PermissionsAPI } from './api/permissions'
import { type OpenRionExtensionPage, RionPagesAPI } from './api/rion-pages'
import { SessionStorageAPI } from './api/session-storage'
import { TabsAPI } from './api/tabs'
import { WebNavigationAPI } from './api/web-navigation'
import { ExtensionContext } from './context'
import { ChromeExtensionImpl } from './impl'
import { checkLicense, License } from './license'
import { ExtensionRouter } from './router'
import { ExtensionStore } from './store'

export interface RionChromeExtensionOptions extends ChromeExtensionImpl {
  license: License
  preloadPath: string
  session?: Electron.Session
  onCompatibilityReady?: CompatibilityReadyCallback
  /** Without a host every page request is refused. */
  openExtensionPage?: OpenRionExtensionPage
}

const sessionMap = new WeakMap<Electron.Session, RionChromeExtensions>()

/**
 * Audited fork entry point. Only the bounded APIs instantiated below enter
 * Rion's compiled graph; the upstream native-messaging and socket transports
 * remain corresponding source, not executable product code.
 */
export class RionChromeExtensions extends EventEmitter {
  static fromSession(session: Electron.Session) {
    return sessionMap.get(session)
  }

  readonly #ctx: ExtensionContext
  readonly #tabs: TabsAPI
  readonly #contextMenus: RionContextMenusAPI
  readonly #action: RionActionAPI

  constructor(opts: RionChromeExtensionOptions) {
    super()
    const {
      license,
      onCompatibilityReady = () => undefined,
      openExtensionPage = () => false,
      preloadPath,
      session = electronSession.defaultSession,
      ...impl
    } = opts
    checkLicense(license)
    if (sessionMap.has(session)) throw new Error('RION_EXTENSION_COMPAT_SESSION_EXISTS')
    if (!existsSync(preloadPath)) throw new Error('RION_EXTENSION_COMPAT_PRELOAD_NOT_FOUND')

    const router = new ExtensionRouter(session)
    const store = new ExtensionStore(impl)
    this.#ctx = { emit: this.emit.bind(this), router, session, store }
    this.#tabs = new TabsAPI(this.#ctx)
    this.#contextMenus = new RionContextMenusAPI(this.#ctx)
    this.#action = new RionActionAPI(this.#ctx)
    new RionPagesAPI(this.#ctx, openExtensionPage)
    new AlarmsAPI(this.#ctx)
    new CommandsAPI(this.#ctx)
    new CompatibilityAPI(this.#ctx, onCompatibilityReady)
    new NotificationsAPI(this.#ctx)
    new OffscreenAPI(this.#ctx)
    new PermissionsAPI(this.#ctx)
    new SessionStorageAPI(this.#ctx)
    new WebNavigationAPI(this.#ctx)

    const sessionExtensions = session.extensions || session
    sessionExtensions.setMaxListeners?.(100)
    session.registerPreloadScript({
      id: 'rion-crx-frame-v1',
      type: 'frame',
      filePath: preloadPath,
    })
    session.registerPreloadScript({
      id: 'rion-crx-service-worker-v1',
      type: 'service-worker',
      filePath: preloadPath,
    })
    sessionMap.set(session, this)
  }

  addTab(tab: Electron.WebContents, window: Electron.BaseWindow) {
    this.#checkSession(tab)
    this.#ctx.store.addTab(tab, window)
    this.#contextMenus.addTab(tab, window)
  }

  removeTab(tab: Electron.WebContents) {
    this.#checkSession(tab)
    this.#contextMenus.removeTab(tab)
    this.#ctx.store.removeTab(tab)
  }

  moveTab(tab: Electron.WebContents, previous: Electron.BaseWindow, next: Electron.BaseWindow) {
    this.#checkSession(tab)
    this.#contextMenus.removeTab(tab)
    this.#ctx.store.moveTab(tab, previous, next)
    this.#contextMenus.addTab(tab, next)
  }

  selectTab(tab: Electron.WebContents) {
    this.#checkSession(tab)
    if (this.#ctx.store.tabs.has(tab)) this.#tabs.onActivated(tab.id)
  }

  /** The toolbar button of a loaded extension for this tab, or null without one. */
  inspectAction(extension: Electron.Extension, tab: Electron.WebContents): RionExtensionAction | null {
    this.#checkSession(tab)
    return this.#action.inspect(extension, tab.id)
  }

  /** Tells an extension without a popup that a person clicked its button. */
  clickAction(extensionId: string, tab: Electron.WebContents) {
    this.#checkSession(tab)
    this.#action.click(extensionId, tab)
  }

  #checkSession(tab: Electron.WebContents) {
    if (this.#ctx.session !== tab.session) {
      throw new TypeError('RION_EXTENSION_COMPAT_TAB_SESSION_MISMATCH')
    }
  }
}
