// @vitest-environment jsdom
import { workspaceStartPageWithSites } from "../src/electron/main/workspaceStartSites";
import { workspaceWebChromeCopy } from "../src/electron/main/workspaceWebStatus";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildWorkspaceStartPage } from "../scripts/generateWorkspaceStartPage.mjs";
import { WORKSPACE_START_URL, isWorkspaceStartUrl, workspaceWebLaunchUrl } from "../src/shared/workspaceStartPage";
import { installWorkspaceWebAddress, resolveWorkspaceWebAddress } from "../src/shared/workspaceWebAddress";
import { parseWorkspaceWebChromeAction, parseWorkspaceWebChromeState } from "../src/shared/workspaceWebChrome";
import categories from "../src/shared/workspaceWebCategories.json";
import catalog from "../src/shared/workspaceWebCatalog.json";

describe("packaged website entrance", () => {
  it("ships the exact offline catalog, tokens and four locales without scripts or a search input", () => {
    const html = buildWorkspaceStartPage(pathToFileURL(`${process.cwd()}/`));
    expect(readFileSync(`${process.cwd()}/src/shared/generated/workspace-start.html`, "utf8")).toBe(html);
    const page = new DOMParser().parseFromString(html, "text/html");
    expect(page.querySelector("script,input,iframe")).toBeNull();
    for (const language of ["en", "zh-TW", "zh-CN", "ja"]) {
      expect(page.querySelector(`[data-workspace-drm-notice] [data-language="${language}"]`)?.textContent).toContain("DRM");
    }
    expect(page.querySelectorAll("[data-workspace-drm-notice]")).toHaveLength(1);
    expect([...page.querySelectorAll("a")].map((card) => [card.dataset.workspaceStartSite, card.getAttribute("href")]))
      .toEqual(catalog.map((site) => [site.id, site.startUrl]));
    const groups = [...page.querySelectorAll<HTMLElement>("[data-workspace-start-category]")];
    expect(groups.map(group => group.dataset.workspaceStartCategory)).toEqual(["media", "live", "social", "other"]);
    expect(groups.map(group => group.querySelectorAll("a").length)).toEqual([15, 2, 8, 1]);
    expect(new Set(catalog.map(site => site.id)).size).toBe(26);
    expect(catalog.every(site => site.category in categories)).toBe(true);
    for (const group of groups) {
      const id = group.dataset.workspaceStartCategory;
      expect([...group.querySelectorAll<HTMLElement>("a")].map(card => card.dataset.workspaceStartSite))
        .toEqual(catalog.filter(site => site.category === id).map(site => site.id));
      expect(group.getAttribute("aria-labelledby")).toBe(group.querySelector("h2")?.id);
      for (const language of ["en", "zh-TW", "zh-CN", "ja"]) {
        expect(group.querySelector(`h2 [data-language="${language}"]`)?.textContent).toBeTruthy();
      }
    }
    expect(page.querySelector('[data-workspace-start-site="iqiyi"] [data-language="zh-TW"]')?.textContent).toBe("愛奇藝國際版");
    expect([...page.images].every((image) => image.src.startsWith("data:image/"))).toBe(true);
    for (const language of ["en", "zh-TW", "zh-CN", "ja"]) {
      expect(page.querySelector(`h1 [data-language="${language}"]`)?.textContent).toBeTruthy();
    }
  });

  it("puts escaped personal websites before the packaged catalog", () => {
    const packaged = readFileSync("src/shared/generated/workspace-start.html", "utf8");
    const parse = (html: string) => new DOMParser().parseFromString(html, "text/html");
    const page = parse(workspaceStartPageWithSites(packaged, [
      { name: '"><script>$&</script>', url: "https://guide.example/?a=1&b=2" },
      { name: "攻略站", url: "https://www.wiki.example:8443/" },
      { name: "bad", url: "javascript:alert(1)" }
    ]));
    const cards = [...page.querySelectorAll<HTMLElement>("[data-workspace-start-custom-site]")];
    expect(cards.map((card) => [card.getAttribute("href"), card.querySelector(".name")?.textContent,
      card.querySelector(".domain")?.textContent, card.querySelector(".letter")?.textContent])).toEqual([
      ["https://guide.example/?a=1&b=2", '"><script>$&</script>', "guide.example", '"'],
      ["https://www.wiki.example:8443/", "攻略站", "wiki.example:8443", "攻"]
    ]);
    expect(page.querySelector("script")).toBeNull();
    expect(page.querySelector(".site-groups")!.firstElementChild!.contains(cards[0]!)).toBe(true);
    expect(page.querySelectorAll("[data-workspace-start-site]")).toHaveLength(26);
    const empty = workspaceStartPageWithSites(packaged, []);
    expect(empty).not.toContain("rion-custom-sites");
    expect(parse(empty).querySelector("#category-custom")).toBeNull();
  });

  it.each(["macos", "windows"])("distinguishes configured and internal URLs on %s", (platform) => {
    const nativeUrl = platform === "windows" ? "http://rion-start.home/" : WORKSPACE_START_URL;
    expect(workspaceWebLaunchUrl(" ")).toBe(WORKSPACE_START_URL);
    expect(workspaceWebLaunchUrl("https://example.test/")).toBe("https://example.test/");
    expect(isWorkspaceStartUrl(nativeUrl)).toBe(platform === "macos");
    expect(isWorkspaceStartUrl(`${WORKSPACE_START_URL}?injected=1`)).toBe(false);
    const identity = { surfaceId: "web-1", generation: 1 };
    expect(parseWorkspaceWebChromeState({ ...identity, url: WORKSPACE_START_URL, canGoBack: false, canGoForward: false, resolvedTheme: "light", language: "en", labels: workspaceWebChromeCopy("en") })).not.toBeNull();
    expect(parseWorkspaceWebChromeAction({ ...identity, type: "navigate", url: WORKSPACE_START_URL })).toBeNull();
    expect(resolveWorkspaceWebAddress(WORKSPACE_START_URL)).toBeNull();
  });

  it("keeps the internal address blank on focus, blur and Escape while following real navigation", () => {
    document.body.innerHTML = '<form><input></form>';
    const input = document.querySelector("input")!;
    const apply = installWorkspaceWebAddress(input, document.querySelector("form")!, () => undefined);
    apply(WORKSPACE_START_URL);
    expect(input.value).toBe("");
    input.focus();
    expect(input.value).toBe("");
    input.value = "unsent";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(input.value).toBe("");
    apply("https://www.youtube.com/");
    expect(input.value).toBe("youtube.com/");
    apply(WORKSPACE_START_URL);
    expect(input.value).toBe("");
  });
});
