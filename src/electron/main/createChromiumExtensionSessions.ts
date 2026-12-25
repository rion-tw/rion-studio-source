import { join } from "node:path";

import { BrowserWindow, Menu, screen, shell } from "electron";

import type { ElectronCoreCommandPort } from "./coreApiDispatcher";
import { ChromiumExtensionPageWindows } from "./chromiumExtensionPageWindows";
import { ChromiumExtensionSessions } from "./chromiumExtensionSessions";
import { setGameWindowMenuItemsEnabled } from "./electronApplicationMenuCommands";
import type { ElectronOperationalLogger } from "./electronOperationalLogger";

export function createChromiumExtensionSessions(
  core: ElectronCoreCommandPort,
  logger: Pick<ElectronOperationalLogger, "extensionDiagnostic">
): ChromiumExtensionSessions {
  return new ChromiumExtensionSessions(core, {
    compatibilityPreloadPath: join(import.meta.dirname, "../preload/extensionCompat.cjs"),
    logger,
    pageWindows: new ChromiumExtensionPageWindows({
      createWindow: (options) => new BrowserWindow(options),
      onError: (error) => logger.extensionDiagnostic(
        "warn", "extension_page_open_failed", "An extension page could not open.", {}, error,
        "EXTENSIONS_PAGE_UNAVAILABLE"
      ),
      onFocusChange: (focused) =>
        setGameWindowMenuItemsEnabled(Menu.getApplicationMenu(), !focused),
      openExternal: (url) => shell.openExternal(url, { activate: true }),
      pointer: () => screen.getCursorScreenPoint(),
      workArea: (point) => screen.getDisplayNearestPoint(point).workArea
    })
  });
}
