import { ExtensionApiError } from '../api-error'
import type { ExtensionContext } from '../context'
import type { ExtensionEvent } from '../router'

export interface RionExtensionPageRequest {
  extension: Electron.Extension
  /** The extension page that asks, or null for its service worker. */
  opener: Electron.WebContents | null
  url: string
}

/** Returns false to refuse the request. */
export type OpenRionExtensionPage = (request: RionExtensionPageRequest) => boolean

/** Resolves a path to a page of exactly this extension. */
export function extensionPageUrl(extension: Electron.Extension, path: unknown): string | null {
  if (typeof path !== 'string' || !path || path.length > 8192) return null
  try {
    const { href } = new URL(path, extension.url)
    return href.startsWith(extension.url) ? href : null
  } catch {
    return null
  }
}

export function extensionOptionsUrl(extension: Electron.Extension): string | null {
  const { options_page: page, options_ui: ui } = extension.manifest ?? {}
  return extensionPageUrl(extension, ui?.page) ?? extensionPageUrl(extension, page)
}

/** Lets an extension ask for its own pages. The host alone owns every window. */
export class RionPagesAPI {
  constructor(ctx: ExtensionContext, private readonly openPage: OpenRionExtensionPage) {
    const handle = ctx.router.apiHandler()
    handle('runtime.openOptionsPage', (event) => {
      const url = extensionOptionsUrl(event.extension)
      if (!url) throw new ExtensionApiError('RION_EXTENSION_OPTIONS_PAGE_MISSING')
      this.open(event, url, 'runtime.openOptionsPage')
    })
    handle('tabs.create', (event, details?: chrome.tabs.CreateProperties) => {
      const target = details?.url
      const url = extensionPageUrl(event.extension, target) ??
        (typeof target === 'string' && target.startsWith('https://') ? target : null)
      if (!url) throw new ExtensionApiError('RION_EXTENSION_API_UNAVAILABLE:tabs.create')
      this.open(event, url, 'tabs.create')
      // The page opens outside the Role's tabs, so it never gets a tab ID.
      return { active: true, id: -1, index: -1, url, windowId: -1 }
    })
  }

  private open(event: ExtensionEvent, url: string, api: string) {
    const opener = event.type === 'frame' ? event.sender : null
    if (!this.openPage({ extension: event.extension, opener, url })) {
      throw new ExtensionApiError(`RION_EXTENSION_API_UNAVAILABLE:${api}`)
    }
  }
}
