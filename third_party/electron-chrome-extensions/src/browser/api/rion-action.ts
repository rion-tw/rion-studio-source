import { ExtensionApiError } from '../api-error'
import type { ExtensionContext } from '../context'
import type { ExtensionEvent } from '../router'
import { extensionPageUrl } from './rion-pages'

interface ActionState {
  enabled?: boolean
  popup?: string
}

export interface RionExtensionAction {
  enabled: boolean
  /** Null when the extension handles the click itself. */
  popupUrl: string | null
}

/** The toolbar button state of each extension, bound to one Role's Session. */
export class RionActionAPI {
  private readonly shared = new Map<string, ActionState>()
  private readonly tabs = new Map<number, Map<string, ActionState>>()

  constructor(private readonly ctx: ExtensionContext) {
    const handle = ctx.router.apiHandler()
    handle('action.setPopup', (event, details) => {
      const popup = details?.popup === '' ? '' : extensionPageUrl(event.extension, details?.popup)
      if (popup === null) throw new ExtensionApiError('RION_EXTENSION_ACTION_POPUP_INVALID')
      this.change(event, details.tabId).popup = popup
    })
    handle('action.getPopup', ({ extension }, details) =>
      this.inspect(extension, details?.tabId)?.popupUrl ?? '')
    handle('action.enable', (event, tabId) => { this.change(event, tabId).enabled = true })
    handle('action.disable', (event, tabId) => { this.change(event, tabId).enabled = false })
    handle('action.isEnabled', ({ extension }, tabId) =>
      this.inspect(extension, tabId)?.enabled ?? false)
    ctx.session.extensions.on('extension-unloaded', (_event, extension) => {
      this.shared.delete(extension.id)
      for (const states of this.tabs.values()) states.delete(extension.id)
    })
    ctx.store.on('tab-added', (tab: Electron.WebContents) => {
      // As in Chrome, a new document drops the state set for its tab.
      const tabId = tab.id
      const clear = () => { this.tabs.delete(tabId) }
      tab.on('did-navigate', clear)
      tab.once('destroyed', clear)
    })
  }

  /** Null when the extension has no toolbar button. */
  inspect(extension: Electron.Extension, tabId?: number): RionExtensionAction | null {
    const { action } = extension.manifest ?? {}
    if (!action || typeof action !== 'object') return null
    const states = [this.tabs.get(tabId ?? -1)?.get(extension.id), this.shared.get(extension.id)]
    const popup = states.find((state) => state?.popup !== undefined)?.popup ??
      extensionPageUrl(extension, action.default_popup)
    return {
      enabled: states.find((state) => state?.enabled !== undefined)?.enabled ?? true,
      popupUrl: popup || null,
    }
  }

  click(extensionId: string, tab: Electron.WebContents) {
    const details = this.ctx.store.tabDetailsCache.get(tab.id)
    if (details) this.ctx.router.sendEvent(extensionId, 'action.onClicked', details)
  }

  private change({ extension }: ExtensionEvent, tabId: unknown): ActionState {
    if (tabId !== undefined && tabId !== null && !this.ctx.store.getTabById(tabId as number)) {
      throw new ExtensionApiError('RION_EXTENSION_ACTION_TAB_NOT_FOUND')
    }
    let states = this.shared
    if (typeof tabId === 'number') {
      states = this.tabs.get(tabId) ?? new Map()
      this.tabs.set(tabId, states)
    }
    const state = states.get(extension.id) ?? {}
    states.set(extension.id, state)
    return state
  }
}
