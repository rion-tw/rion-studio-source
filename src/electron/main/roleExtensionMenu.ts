import type { MenuItemConstructorOptions } from "electron";

import type { ExtensionPageRequest } from "../../shared/extensions";
import type { AppLanguage } from "../../shared/types";
import type { RoleExtensionPages } from "./chromiumExtensionSessions";

interface Labels {
  readonly action: string;
  readonly failed: string;
  readonly options: string;
}

export const ROLE_EXTENSION_MENU_LABELS: Readonly<Record<AppLanguage, Labels>> = {
  "zh-TW": { action: "開啟", failed: "無法開啟擴充功能", options: "設定" },
  "zh-CN": { action: "打开", failed: "无法打开扩展程序", options: "设置" },
  ja: { action: "開く", failed: "拡張機能を開けません", options: "設定" },
  en: { action: "Open", failed: "Couldn't open the extension", options: "Settings" }
};

/** One titled group per extension, with only the pages it offers right now. */
export function roleExtensionMenuTemplate(
  extensions: readonly RoleExtensionPages[],
  language: AppLanguage,
  open: (request: Omit<ExtensionPageRequest, "roleId">) => void
): MenuItemConstructorOptions[] {
  const labels = ROLE_EXTENSION_MENU_LABELS[language];
  return extensions.flatMap(({ action, extensionId, name, options }, index) => [
    ...(index > 0 ? [{ type: "separator" as const }] : []),
    // Windows reads `&` as an access key marker.
    { enabled: false, label: name.replaceAll("&", "&&") },
    ...(action ? [{ click: () => open({ extensionId, page: "action" }), label: labels.action }] : []),
    ...(options ? [{ click: () => open({ extensionId, page: "options" }), label: labels.options }] : [])
  ]);
}
