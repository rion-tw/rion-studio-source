// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  readStoredLanguage,
  resolvePreferredLanguage
} from "../src/renderer/src/i18n";
import ja from "../src/renderer/src/i18n/ja.json";
import zhCN from "../src/renderer/src/i18n/zh-CN.json";
import zhTW from "../src/renderer/src/i18n/zh-TW.json";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("preferred application language", () => {
  it.each([
    [["zh-TW", "ja-JP"], "zh-TW"],
    [["ja-JP", "zh-TW"], "ja"],
    [["fr-FR", "zh-HK"], "zh-TW"],
    [["zh-CN", "zh-TW"], "zh-CN"],
    [["en-US", "zh-TW"], "en"],
    [["fr-FR", "en-GB", "ja-JP"], "en"],
    [["fr-FR", "de-DE"], "en"]
  ])("uses the first supported locale from %j", (locales, expected) => {
    expect(resolvePreferredLanguage(locales)).toBe(expected);
  });

  it.each([
    ["zh-Hant", "zh-TW"],
    ["zh-Hant-TW", "zh-TW"],
    ["zh-MO", "zh-TW"],
    ["zh-Hans", "zh-CN"],
    ["zh-Hans-CN", "zh-CN"],
    ["zh-SG", "zh-CN"],
    ["zh", "zh-CN"],
    ["ja-JP", "ja"]
  ])("maps %s to %s", (locale, expected) => {
    expect(resolvePreferredLanguage([locale])).toBe(expected);
  });

  it("prefers a valid stored language over the system languages", () => {
    localStorage.setItem("language", "ja");
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["zh-TW", "en-US"]);

    expect(readStoredLanguage("language")).toBe("ja");
  });

  it("falls back to the preferred system language for an invalid stored value", () => {
    localStorage.setItem("language", "fr");
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["zh-TW", "ja-JP"]);

    expect(readStoredLanguage("language")).toBe("zh-TW");
  });
});

describe("translated strings", () => {
  it("writes the Simplified Chinese locale only in Simplified Chinese", () => {
    // GB 2312 holds no Traditional-only characters; its level 1 and 2 rows are B0-F7.
    const decoder = new TextDecoder("gb2312");
    const simplified = new Set<string>();
    for (let lead = 0xb0; lead <= 0xf7; lead += 1) {
      for (let trail = 0xa1; trail <= 0xfe; trail += 1) {
        simplified.add(decoder.decode(new Uint8Array([lead, trail])));
      }
    }
    const violations = Object.entries(zhCN)
      // Language names stay in their own script.
      .filter(([key]) => !key.startsWith("language."))
      .filter(([, value]) => [...value].some((character) =>
        /[\u4e00-\u9fff「」『』]/u.test(character) && !simplified.has(character)))
      .map(([key, value]) => `${key}: ${value}`);
    expect(violations).toEqual([]);
  });

  it("warns in every language that clearing role data ends the login", () => {
    expect(zhTW["confirm.clearRoleData.stop"]).toContain("登入");
    expect(zhCN["confirm.clearRoleData.stop"]).toContain("登录");
    expect(ja["confirm.clearRoleData.stop"]).toContain("ログイン");
  });
});
