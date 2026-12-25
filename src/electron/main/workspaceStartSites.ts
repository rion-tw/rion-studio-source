import en from "../../renderer/src/i18n/en.json";
import ja from "../../renderer/src/i18n/ja.json";
import zhCN from "../../renderer/src/i18n/zh-CN.json";
import zhTW from "../../renderer/src/i18n/zh-TW.json";
import type { WebShortcutRecord } from "../../shared/generated";
import { canonicalWorkspaceWebUrl } from "../../shared/workspaceWebChrome";

/** Written into the packaged page by scripts/generateWorkspaceStartPage.mjs. */
const CUSTOM_SITES_MARKER = "<!--rion-custom-sites-->";

const translations = { en, "zh-TW": zhTW, "zh-CN": zhCN, ja };

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** Places the person's own websites in front of the packaged catalog. */
export function workspaceStartPageWithSites(
  page: string,
  sites: readonly WebShortcutRecord[]
): string {
  const cards = sites.flatMap(({ name, url }) => {
    const destination = canonicalWorkspaceWebUrl(url);
    if (!destination) return [];
    const domain = new URL(destination).host.replace(/^www\./u, "");
    const initial = [...name][0]?.toLocaleUpperCase() ?? "";
    return [`<a class="site" data-workspace-start-custom-site href="${escapeHtml(destination)}" target="_self"><span class="brand letter" aria-hidden="true">${escapeHtml(initial)}</span><span><span class="name">${escapeHtml(name)}</span><span class="domain">${escapeHtml(domain)}</span></span></a>`];
  });
  if (cards.length === 0) return page.replace(CUSTOM_SITES_MARKER, "");
  const heading = Object.entries(translations).map(([language, messages]) =>
    `<span data-language="${language}">${escapeHtml(messages["workspaces.webCustomSites"])}</span>`).join("");
  const group = `<section class="site-group" aria-labelledby="category-custom"><h2 id="category-custom">${heading}</h2><div class="sites">${cards.join("\n")}</div></section>\n`;
  return page.replace(CUSTOM_SITES_MARKER, () => group);
}
