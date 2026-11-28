import { join } from "node:path";
import { appendFile } from "node:fs/promises";
import { $, browser, expect } from "@wdio/globals";
import type {} from "@wdio/electron-service";
import { electronDesktopE2eProbe } from "./electron-driver";
import { observeStore, recordStoreEvidence, storeState } from "./extensions-store-evidence";
import { setInputValue } from "./ui";

const BUSTER = "Buster: Captcha Solver for Humans";
const ID = "mpbjkejclgfgadiemmefgebjfooflfhl";
const SEARCH = 'input[type="search"],input[aria-label*="Search"],input[placeholder*="Search"]';
const NO_SEARCH_RESULTS = '//*[normalize-space(text())="No search results"]';

/**
 * The store header collapses its search field behind a Search button at
 * narrow widths (720px, seen 2026-11-15 in the embedded store view). Expand it
 * through that visible button only while the field itself is not displayed.
 */
export async function revealStoreSearch(): Promise<WebdriverIO.Element> {
  await browser.waitUntil(async () => {
    // Re-query each pass: the store may replace the field while expanding it.
    const field = $(SEARCH);
    if (await field.isClickable()) return true;
    // Only a collapsed (undisplayed) field is expanded. At wider widths the
    // same-named button submits the query, so a field that is displayed but
    // briefly not clickable is only awaited.
    if (await field.isDisplayed()) return false;
    const expand = $('header[role="banner"] button[aria-label="Search"]');
    if (await expand.isDisplayed()) await expand.click();
    return false;
  }, { timeout: 30_000, interval: 500, timeoutMsg: "The store search field never became clickable" });
  return $(SEARCH).getElement();
}

export function storeDetailLinkSelector(extensionId: string): string {
  if (!/^[a-p]{32}$/.test(extensionId)) throw new Error("Invalid store extension ID");
  // A Google sign-in link can embed this detail URL in its continue parameter.
  // Match the destination itself, excluding reviews/report subpaths as well.
  return ["./detail/", "/detail/", "https://chromewebstore.google.com/detail/"].flatMap(prefix => [
    `a[href^="${prefix}"][href$="/${extensionId}"]`,
    `a[href^="${prefix}"][href*="/${extensionId}?"]`
  ]).join(",");
}

/** Both visible paths must render the remote document, not an app-owned selection. */
export async function verifyBusterStoreNavigation(processId: number, mainHandle: string): Promise<void> {
  const storeId = await observeStore();
  try { await verifyNavigation(processId, mainHandle, storeId); }
  catch (error) {
    await recordStoreEvidence(storeId, "failure", true).catch(evidenceError => console.error(evidenceError));
    throw error;
  }
}

async function verifyNavigation(processId: number, mainHandle: string, storeId: number): Promise<void> {
  const storeHandle = await browser.getWindowHandle();
  const category = await storeState(storeId);
  for (const mode of ["result", "suggestion", "keyboard"] as const) {
    let source: { url: string; index: number };
    const page = await storeState(storeId);
    await revealStoreSearch();
    // History Back restores the query text without opening suggestions.
    // Re-enter it through the visible field for each navigation path.
    await setInputValue(SEARCH, BUSTER);
    if (mode === "result") {
      await browser.keys("Enter");
      await browser.waitUntil(async () => new URL(await browser.getUrl()).pathname.startsWith("/search/"), {
        timeout: 30_000, timeoutMsg: "The visible search did not commit its results document"
      });
      await awaitStoreResult(ID, storeId, mainHandle, storeHandle);
      const result = await $(storeDetailLinkSelector(ID));
      await result.waitForClickable({ timeout: 30_000 });
      source = await storeState(storeId);
      await result.click();
    } else {
      const suggestionSelector = `//*[@role="listbox"]//*[@role="option" and contains(., "${BUSTER}")]`;
      const suggestion = await $(suggestionSelector);
      await suggestion.waitForDisplayed({ timeout: 30_000 });
      source = page;
      if (mode === "keyboard") {
        // Google's bar loads its (hidden) promotion callout once per session.
        // On a narrow header that pops the search field's same-document
        // history entry and takes focus, so the keys reach nothing. Retype
        // through the visible field only after that pop is observed.
        for (let attempt = 1; ; attempt++) {
          await $(suggestionSelector).waitForDisplayed({ timeout: 30_000 });
          const typed = await storeState(storeId);
          await browser.keys(["ArrowDown", "Enter"]);
          const atDetail = async () => new URL(await browser.getUrl()).pathname.endsWith(`/${ID}`);
          let opened = false;
          await browser.waitUntil(async () => {
            if ((opened = await atDetail())) return true;
            if (typed.index > page.index && (await storeState(storeId)).index < typed.index) return true;
            // The pop can precede the keys: focus left the field and its
            // suggestions closed without a navigation.
            const focused = await browser.execute(selector => document.activeElement?.matches(selector) ?? false, SEARCH);
            return !focused && !(await $(suggestionSelector).isDisplayed());
          }, { timeout: 30_000, timeoutMsg: "Buster keyboard selection neither navigated nor lost its search field" });
          if (opened || (await atDetail()) || attempt === 3) break;
          await revealStoreSearch();
          await setInputValue(SEARCH, BUSTER);
        }
      } else await browser.waitUntil(async () => {
        // Live store suggestions replace their option node while results
        // arrive. A stale WebDriver element has not established a click.
        if (new URL(await browser.getUrl()).pathname.endsWith(`/${ID}`)) return true;
        try {
          await $(suggestionSelector).click();
          return true;
        } catch (error) {
          if (String(error).includes("stale element reference")) return false;
          throw error;
        }
      }, { timeout: 30_000, timeoutMsg: "Visible Buster suggestion did not accept a click" });
    }
    await browser.waitUntil(async () => new URL(await browser.getUrl()).pathname.endsWith(`/${ID}`), {
      timeout: 30_000, timeoutMsg: `Buster ${mode} did not load the real detail URL`
    });
    await waitForStoreDocument(storeId);
    await $(`h1=${BUSTER}`).waitForDisplayed({ timeout: 30_000 });
    const detail = await storeState(storeId);
    if (mode !== "result") {
      // A narrow store header opens its search field by pushing a
      // same-document entry for the category URL, and Google's bar callout
      // can push more (four were seen on Windows CI, 2026-11-28). A
      // suggestion navigation replaces the last one or pushes after it, so
      // every entry from the page to the detail is the category document.
      expect(detail.index).toBeGreaterThan(page.index);
      expect(detail.history.slice(page.index, detail.index))
        .toEqual(Array(detail.index - page.index).fill(page.url));
      source = { url: detail.history[detail.index - 1]!, index: detail.index - 1 };
    }
    expect(detail.index).toBe(source.index + 1);
    await recordStoreEvidence(storeId, `${mode}-detail`);
    await browser.saveScreenshot(join(process.env.RION_STUDIO_E2E_ARTIFACT_DIR!, "screenshots", `buster-${mode}-detail.png`));
    if (mode === "result") {
      const priorDocument = await browser.execute(() => performance.timeOrigin);
      await browser.switchToWindow(mainHandle);
      await clickStoreToolbar("Reload", storeId);
      await browser.switchToWindow(storeHandle);
      await browser.waitUntil(async () => (await browser.execute(() => performance.timeOrigin)) !== priorDocument, {
        timeout: 30_000, timeoutMsg: "Store Reload did not replace the remote document"
      });
      await waitForStoreDocument(storeId, detail);
      await $(`h1=${BUSTER}`).waitForDisplayed({ timeout: 30_000 });
      expect((await storeState(storeId)).history).toEqual(detail.history);
      await recordStoreEvidence(storeId, `${mode}-reload`);
    }
    await browser.switchToWindow(mainHandle);
    expect((await electronDesktopE2eProbe()).processId).toBe(processId);
    await clickStoreToolbar("Back", storeId);
    await browser.switchToWindow(storeHandle);
    await waitForStoreDocument(storeId, source);
    expect((await storeState(storeId)).history).toEqual(detail.history);
    if (mode === "result") {
      // Windows uses pageLoadStrategy:none. A committed history URL alone
      // does not prove that the restored search document is ready to leave.
      await awaitStoreResult(ID, storeId, mainHandle, storeHandle);
      await browser.switchToWindow(mainHandle);
      await clickStoreToolbar("Forward", storeId);
      await browser.switchToWindow(storeHandle);
      await waitForStoreDocument(storeId, detail);
      await $(`h1=${BUSTER}`).waitForDisplayed({ timeout: 30_000 });
      expect((await storeState(storeId)).history).toEqual(detail.history);
      await recordStoreEvidence(storeId, "result-forward");
      await browser.switchToWindow(mainHandle);
      await clickStoreToolbar("Back", storeId);
      await browser.switchToWindow(storeHandle);
      await waitForStoreDocument(storeId, source);
      await awaitStoreResult(ID, storeId, mainHandle, storeHandle);
    }
    if (mode === "result") {
      await awaitStoreResult(ID, storeId, mainHandle, storeHandle);
    } else {
      expect(new URL(await browser.getUrl()).pathname).toBe("/category/extensions");
    }
    await recordStoreEvidence(storeId, `${mode}-back`);
    if (mode === "result") {
      // Suggestions belong to the category search field. A restored results
      // document can retain query text without reopening its suggestion menu.
      // Google's bar can load its promotion callout before the query commits
      // (seen 2026-11-28), pushing same-document category entries after the
      // initial one. Back then returns to the entry directly before the
      // results, which must still be the category document.
      expect(source.index).toBeGreaterThan(category.index);
      expect(detail.history.slice(category.index, source.index))
        .toEqual(Array(source.index - category.index).fill(category.url));
      await browser.switchToWindow(mainHandle);
      await clickStoreToolbar("Back", storeId);
      await browser.switchToWindow(storeHandle);
      await waitForStoreDocument(storeId, { url: category.url, index: source.index - 1 });
    }
  }
}

/** A visible store query's result link, tolerating a transient empty answer. */
export async function awaitStoreSearchResult(extensionId: string, mainHandle: string): Promise<WebdriverIO.Element> {
  await browser.waitUntil(async () => new URL(await browser.getUrl()).pathname.startsWith("/search/"), {
    timeout: 30_000, timeoutMsg: "The visible search did not commit its results document"
  });
  await awaitStoreResult(extensionId, await observeStore(), mainHandle, await browser.getWindowHandle());
  return $(storeDetailLinkSelector(extensionId)).getElement();
}

/**
 * The live store can answer an exact query with an empty "No search results"
 * document, both on submit and when Back restores the results entry (seen
 * 2026-11-28 on macOS CI for Buster and AdBlock). Reload that same entry
 * through the visible toolbar, which adds no history entry, at most twice
 * before requiring the result.
 */
async function awaitStoreResult(
  extensionId: string, storeId: number, mainHandle: string, storeHandle: string
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    let empty = false;
    await browser.waitUntil(async () => {
      if (await $(storeDetailLinkSelector(extensionId)).isDisplayed()) return true;
      empty = await $(NO_SEARCH_RESULTS).isDisplayed();
      return empty;
    }, { timeout: 30_000, timeoutMsg: "The store results showed neither the extension nor an empty result" });
    if (!empty || attempt === 3) break;
    const emptyDocument = await browser.execute(() => performance.timeOrigin);
    await browser.switchToWindow(mainHandle);
    await clickStoreToolbar("Reload", storeId);
    await browser.switchToWindow(storeHandle);
    await browser.waitUntil(async () => (await browser.execute(() => performance.timeOrigin)) !== emptyDocument, {
      timeout: 30_000, timeoutMsg: "Store Reload did not replace the empty results document"
    });
    await waitForStoreDocument(storeId);
  }
  await $(storeDetailLinkSelector(extensionId)).waitForDisplayed({ timeout: 30_000 });
}

async function waitForStoreDocument(id: number, target?: { url: string; index: number }): Promise<void> {
  // A committed history URL can precede replacement of the old DOM. Read the
  // exact store WebContents loading boundary before inspecting its document.
  await browser.waitUntil(async () => {
    const state = await storeState(id);
    return !state.loading && (!target || (state.url === target.url && state.index === target.index));
  }, { timeout: 30_000, timeoutMsg: "The exact store history entry did not finish loading its document" });
  if (target) expect(await browser.getUrl()).toBe(target.url);
}

async function clickStoreToolbar(action: "Back" | "Forward" | "Reload", id: number): Promise<void> {
  const button = await $(`button[aria-label="${action}"]`);
  await button.waitForClickable({ timeout: 30_000 });
  // Observe the visible click in the launcher before switching into its native
  // child view. A successful WebDriver command alone does not prove which
  // document consumed the input on Windows.
  await browser.execute(() => {
    const observed = window as unknown as { __rionE2eToolbarClicks: string[] };
    observed.__rionE2eToolbarClicks = [];
    document.addEventListener("click", event => {
      const target = event.target as Element;
      observed.__rionE2eToolbarClicks.push(
        target.closest("button")?.getAttribute("aria-label") ?? target.tagName
      );
    }, { once: true, capture: true });
  });
  await button.click();
  const clicks = await browser.execute(() =>
    (window as unknown as { __rionE2eToolbarClicks: string[] }).__rionE2eToolbarClicks);
  const after = await storeState(id);
  await appendFile(join(process.env.RION_STUDIO_E2E_ARTIFACT_DIR!, "store-toolbar.jsonl"),
    JSON.stringify({ action, clicks, after }) + "\n");
  expect(clicks).toEqual([action]);
}
