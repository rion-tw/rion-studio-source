import { randomUUID } from "node:crypto";

import { $, $$, browser, expect } from "@wdio/globals";
import { Key } from "webdriverio";

import type { Macro, Role } from "../../../src/shared/types";
import {
  createCutoverGame,
  createCutoverRole,
  cutoverFixtureUrl,
  findCutoverRole,
  findCutoverWorkspace,
  openCutoverSection,
  openCutoverWorkspace,
  prepareWorkspaceCutover,
  requiredCutoverEnvironment,
  waitCutoverWorkspaceTab
} from "../support/chromium-workspace-cutover";
import { electronDesktopE2eWorkspaceWebRuntime } from "../support/electron-driver";
import { withRolePageTarget } from "../support/electron-role-surface";
import { waitFixtureEvent, fixtureCursor } from "../support/fixture";
import { rendererCall } from "../support/renderer-bridge";
import {
  clickDialogButton,
  clickEntityMenuAction,
  clickWorkspaceCreateAction,
  clickWorkspaceSlot,
  navigate,
  scrollLayoutControlIntoView,
  selectEntityItems,
  setEditorName,
  setInputValue,
  setNumericInputValue,
  submitEditor,
  waitForRoute
} from "../support/ui";
import { createChromiumMacroWindow } from "./chromium-macro-cutover-support";

// [journey:CHROMIUM-MACOS-APPKIT-ROLE-ORGANIZATION-096]
// [journey:CHROMIUM-WINDOWS-ROLE-ORGANIZATION-096]
// [journey:CHROMIUM-MACOS-APPKIT-MACRO-LIMIT-HISTORY-SHARE-097]
// [journey:CHROMIUM-WINDOWS-MACRO-LIMIT-HISTORY-SHARE-097]
// [journey:CHROMIUM-MACOS-APPKIT-WORKSPACE-CELL-TOOLS-098]
// [journey:CHROMIUM-WINDOWS-WORKSPACE-CELL-TOOLS-098]
// [journey:CHROMIUM-MACOS-APPKIT-DATA-BACKUP-099]
// [journey:CHROMIUM-WINDOWS-DATA-BACKUP-099]
// [journey:CHROMIUM-MACOS-APPKIT-DESKTOP-PREFERENCES-100]
// [journey:CHROMIUM-WINDOWS-DESKTOP-PREFERENCES-100]

const TAGGED_ROLE = "Daily Tools Healer";
const PLAIN_ROLE = "Daily Tools Alt";
const ROLE_NOTES = "Level 80, needs a new staff";
const ROLE_TAG = "Healer";
const MACRO_NAME = "Daily Tools Macro";
const WORKSPACE_NAME = "Daily Tools Workspace";
const SITE_NAME = "Daily Tools Site";
const SITE_FIXTURE_ID = "chromium-daily-tools-site";
const START_PAGE = "rion-start://home/";

/** Waits for a control, brings it into view, and waits until it can be used. */
async function reachable(selector: string): Promise<WebdriverIO.Element> {
  const control = await $(selector);
  await control.waitForExist({ timeout: 10_000 });
  await scrollLayoutControlIntoView(control);
  await control.waitForClickable({ timeout: 10_000 });
  return await control.getElement();
}

async function findMacros(name: string): Promise<Macro[]> {
  return (await rendererCall("listMacros")).filter((macro) => macro.name === name);
}

async function waitForRunningRoles(roles: readonly Role[], running: boolean): Promise<void> {
  await browser.waitUntil(async () => {
    const statuses = await rendererCall("listRoleStatuses");
    return roles.every((role) => running
      ? statuses.some((status) => status.roleId === role.id && status.state === "running")
      : !statuses.some((status) => status.roleId === role.id));
  }, {
    interval: 100,
    timeout: 60_000,
    timeoutMsg: `The selected Roles did not all ${running ? "start" : "stop"}`
  });
}

async function clickBulkRoleAction(action: "launch" | "stop", label: string): Promise<void> {
  const button = await $(`[data-role-bulk='${action}']`);
  await button.waitForClickable({ timeout: 10_000 });
  await expect(button).toHaveText(label);
  await button.click();
}

/** Notes, tags, the tag filter, opening and stopping several Roles, and undo. */
async function organizeRoles(): Promise<Role> {
  const game = await createCutoverGame(
    "Daily Tools Game", cutoverFixtureUrl("chromium-daily-tools")
  );
  const created = await createCutoverRole(
    game, TAGGED_ROLE, cutoverFixtureUrl("chromium-daily-tools-healer")
  );
  const plain = await createCutoverRole(
    game, PLAIN_ROLE, cutoverFixtureUrl("chromium-daily-tools-alt")
  );
  await openCutoverSection("Roles", "/roles");
  await clickEntityMenuAction(created.id, "Click for actions or drag to reorder", "Edit");
  await waitForRoute(`/roles/${created.id}/edit`);
  const tags = await reachable("#role-tags");
  await tags.click();
  await browser.keys(ROLE_TAG);
  await browser.keys(Key.Enter);
  await $(`button[aria-label='Remove tag ${ROLE_TAG}']`).waitForDisplayed({ timeout: 10_000 });
  const notes = await reachable("#role-notes");
  await notes.setValue(ROLE_NOTES);
  await submitEditor("/roles");
  await browser.waitUntil(async () =>
    (await findCutoverRole(TAGGED_ROLE)).notes === ROLE_NOTES, {
    timeout: 10_000, timeoutMsg: "The Role notes were not saved"
  });
  const tagged = await findCutoverRole(TAGGED_ROLE);
  expect(tagged.tags).toEqual([ROLE_TAG]);

  const filter = await $(`[data-tag-filter='${ROLE_TAG}']`);
  await filter.waitForClickable({ timeout: 10_000 });
  await filter.click();
  await $(`[data-selection-id='${plain.id}']`).waitForExist({ reverse: true, timeout: 10_000 });
  await expect($(`[data-selection-id='${tagged.id}']`)).toBeDisplayed();
  await filter.click();
  await $(`[data-selection-id='${plain.id}']`).waitForDisplayed({ timeout: 10_000 });

  await selectEntityItems([tagged.id, plain.id]);
  await clickBulkRoleAction("launch", "Open 2");
  await waitForRunningRoles([tagged, plain], true);
  await clickBulkRoleAction("stop", "Stop 2");
  await waitForRunningRoles([tagged, plain], false);

  await $("button[aria-label='Clear selection']").click();
  await clickEntityMenuAction(plain.id, "Click for actions or drag to reorder", "Delete");
  await clickDialogButton("Delete");
  const undo = await $("[role='status']").$("button=Undo");
  await undo.waitForClickable({ timeout: 20_000 });
  expect((await rendererCall("listRoles")).map((role) => role.id)).toEqual([tagged.id]);
  await undo.click();
  await $(`[data-selection-id='${plain.id}']`).waitForDisplayed({ timeout: 15_000 });
  expect((await findCutoverRole(PLAIN_ROLE)).id).toBe(plain.id);
  await selectEntityItems([plain.id]);
  await clickBulkRoleAction("launch", "Open 1");
  await waitForRunningRoles([plain], true);
  await clickBulkRoleAction("stop", "Stop 1");
  await waitForRunningRoles([plain], false);
  await $("button[aria-label='Clear selection']").click();
  return tagged;
}

/** Restores a deleted Game Window that first finds all 32 places taken. */
async function restoreWindowAfterMakingRoom(): Promise<void> {
  const listed = () => rendererCall("listGameWindows");
  const create = (name: string) => createChromiumMacroWindow(randomUUID(), name);
  const existing = await listed();
  const target = await create("Undo Target");
  const fillers = [];
  for (let index = existing.length + 1; index < 32; index += 1) {
    fillers.push(await create(`Undo Filler ${index}`));
  }
  await openCutoverSection("Windows", "/game-windows");
  const remove = async (id: string) => {
    await clickEntityMenuAction(id, "Game window actions", "Delete window");
    await clickDialogButton("Delete");
    await $(`[data-selection-id='${id}']`).waitForExist({ reverse: true, timeout: 15_000 });
  };
  await remove(target.id);
  const undo = await $("[role='status']").$("button=Undo");
  await undo.waitForClickable({ timeout: 10_000 });
  fillers.push(await create("Undo Replacement"));
  await undo.click();
  await expect($("[role='alert']")).toHaveText(expect.stringContaining("32 game windows are already saved"));
  expect(await listed()).toHaveLength(32);

  const removed = fillers.shift()!;
  await remove(removed.id);
  const earlier = await $("[role='status']").$("button=Restore earlier deletion");
  await earlier.waitForClickable({ timeout: 10_000 });
  await earlier.click();
  await $(`[data-selection-id='${target.id}']`).waitForExist({ timeout: 15_000 });
  const ids = (await listed()).map((window) => window.id);
  expect(ids).toHaveLength(32);
  expect(ids).not.toContain(removed.id);
  for (const window of [target, ...fillers]) await rendererCall("deleteGameWindow", window.id);
  expect((await listed()).map((window) => window.id)).toEqual(existing.map((window) => window.id));
}

/** A template that stops by itself, the run history, and a shared copy. */
async function runAndShareMacro(role: Role): Promise<Macro> {
  await openCutoverSection("Roles", "/roles");
  await selectEntityItems([role.id]);
  await clickBulkRoleAction("launch", "Open 1");
  await waitForRunningRoles([role], true);
  await openCutoverSection("Macros", "/macros");
  await $("button=Create macro").click();
  await waitForRoute("/macros/new");
  // An empty list has no role-scoped entry; this is the link a role's own
  // New macro button opens.
  await navigate(`/macros/new?roleId=${role.id}`);
  await $(`[aria-label='Remove ${role.name}']`).waitForExist({ timeout: 10_000 });
  await setEditorName(MACRO_NAME);
  const template = await reachable("[data-macro-template='repeat-key']");
  await template.click();
  const limit = await reachable("button[role='switch'][aria-label='Stop after a number of runs']");
  await limit.click();
  await setNumericInputValue($("input[aria-label='Maximum runs']"), "2");
  await submitEditor("/macros");
  const [macro] = await findMacros(MACRO_NAME);
  if (!macro) throw new Error("The limited Macro was not saved");
  expect(macro.roleIds).toEqual([role.id]);
  expect(macro.repeat).toEqual(expect.objectContaining({ maxIterations: 2, type: "loop" }));

  const row = await $(`[data-selection-id='${macro.id}']`);
  const start = await row.$("button[aria-label='Start']");
  await start.waitForClickable({ timeout: 15_000 });
  await start.click();
  await browser.waitUntil(async () => (await rendererCall("listMacroRuns"))
    .some((run) => run.macroId === macro.id), {
    timeout: 30_000, timeoutMsg: "The limited Macro did not stop by itself"
  });
  expect(await rendererCall("listMacroStatuses")).toEqual([]);
  await $("[data-macro-run-history-open]").click();
  const run = await $("[data-macro-run-history] [data-macro-run-outcome='completed']");
  await run.waitForDisplayed({ timeout: 10_000 });
  await expect(run).toHaveText(expect.stringContaining(MACRO_NAME));
  await expect(run).toHaveText(expect.stringContaining("2 runs"));
  await clickDialogButton("Close");

  await clickEntityMenuAction(macro.id, "Macro actions", "Share");
  const code = await $("dialog[open] textarea[aria-label='Share code']").getValue();
  expect(code).toMatch(/^RIONMACRO1:/u);
  await clickDialogButton("Close");
  await $("[data-macro-share-import-open]").click();
  await $("dialog[open] textarea[aria-label='Share code']").setValue(code);
  await $("[data-macro-share-preview]").waitForDisplayed({ timeout: 10_000 });
  await clickDialogButton("Add macro");
  await browser.waitUntil(async () => (await rendererCall("listMacros")).length === 2, {
    timeout: 10_000, timeoutMsg: "The shared Macro was not added"
  });
  const copy = (await rendererCall("listMacros")).find((candidate) => candidate.id !== macro.id);
  expect(copy).toEqual(expect.objectContaining({
    repeat: macro.repeat, roleIds: [], steps: macro.steps
  }));
  return macro;
}

async function openSettingsSection(label: string, section: string): Promise<void> {
  const settings = await $(".settings-mode-sidebar");
  if (!await settings.isExisting()) await openCutoverSection("Settings", "/settings");
  const button = await $(".settings-mode-sidebar").$(`button=${label}`);
  await button.waitForExist({ timeout: 10_000 });
  await scrollLayoutControlIntoView(button);
  await button.click();
  await waitForRoute(`/settings?section=${section}`);
}

async function leaveSettings(): Promise<void> {
  const back = await $(".settings-mode-sidebar").$("button*=Back");
  await back.click();
  await $(".app-main-sidebar").waitForDisplayed({ timeout: 10_000 });
}

async function setDesktopPreferences(): Promise<void> {
  await openSettingsSection("Preferences", "preferences");
  const reminder = await reachable("button[role='combobox'][aria-label='Break reminder']");
  await reminder.click();
  await $("[role='option']=120 minutes").click();
  await expect(reminder).toHaveText("120 minutes");
  const updates = await reachable("button[role='switch'][aria-label='Update extensions automatically']");
  await updates.click();
  await expect(updates).toHaveAttribute("aria-checked", "true");
  await setInputValue("input[aria-label='Name']", SITE_NAME);
  await setInputValue("input[aria-label='Address']", cutoverFixtureUrl(SITE_FIXTURE_ID));
  await $("button=Add").click();
  await $(`button[aria-label='Remove ${SITE_NAME}']`).waitForDisplayed({ timeout: 10_000 });
}

async function verifyDesktopPreferences(): Promise<void> {
  await openSettingsSection("Preferences", "preferences");
  const reminder = await reachable("button[role='combobox'][aria-label='Break reminder']");
  await expect(reminder).toHaveText("120 minutes");
  await expect($("button[role='switch'][aria-label='Update extensions automatically']"))
    .toHaveAttribute("aria-checked", "true");
  await expect($(`button[aria-label='Remove ${SITE_NAME}']`)).toExist();
}

async function restoreDeletedMacro(macro: Macro): Promise<void> {
  await openSettingsSection("Data transfer", "data");
  const create = await reachable("button=Back up now");
  await create.waitForClickable({ timeout: 10_000 });
  await create.click();
  await $("span*=Backup created.").waitForDisplayed({ timeout: 30_000 });
  await leaveSettings();

  await openCutoverSection("Macros", "/macros");
  await clickEntityMenuAction(macro.id, "Macro actions", "Delete");
  await clickDialogButton("Delete");
  await browser.waitUntil(async () => (await findMacros(MACRO_NAME))
    .every((candidate) => candidate.id !== macro.id), {
    timeout: 10_000, timeoutMsg: "The Macro was not deleted"
  });

  await openSettingsSection("Data transfer", "data");
  const [latest] = await $$("[data-testid='data-backups'] li");
  if (!latest) throw new Error("The new backup is not listed");
  await expect(latest).toHaveText(expect.stringContaining("Manual"));
  const restore = await latest.$("button=Restore…");
  await scrollLayoutControlIntoView(restore);
  await restore.click();
  const dialog = await $("[role='dialog']");
  await dialog.waitForDisplayed({ timeout: 10_000 });
  await dialog.$("button=Restore").click();
  await dialog.waitForExist({ reverse: true, timeout: 30_000 });
  // A restore shares the import path, which gives the Macro a new identity.
  await browser.waitUntil(async () => (await findMacros(MACRO_NAME))
    .some((candidate) => candidate.name === MACRO_NAME), {
    timeout: 30_000, timeoutMsg: "Restoring the backup did not bring the Macro back"
  });
  await $("[data-testid='data-backups']").$("p*=Before a restore")
    .waitForExist({ timeout: 10_000 });
  await leaveSettings();
}

/** The person's own website, find in page, and a cell enlarged and restored. */
async function useWebsiteCell(role: Role, mainWindowHandle: string): Promise<void> {
  // A Role already open in its own tab would leave its cell waiting for it.
  await openCutoverSection("Roles", "/roles");
  await selectEntityItems([role.id]);
  await clickBulkRoleAction("stop", "Stop 1");
  await waitForRunningRoles([role], false);
  await openCutoverSection("Workspaces", "/workspaces");
  await clickWorkspaceCreateAction();
  await waitForRoute("/workspaces/new");
  await setEditorName(WORKSPACE_NAME);
  await $("#workspace-slot-content").click();
  await $("[role='option']=Website").click();
  await clickWorkspaceSlot(1);
  await $("#workspace-slot-content").click();
  await $("[role='option']=Role").click();
  await $(`[data-workspace-role-id='${role.id}']`).click();
  await submitEditor("/workspaces");
  const workspace = await findCutoverWorkspace(WORKSPACE_NAME);
  const cursor = await fixtureCursor();
  await openCutoverWorkspace(workspace);
  const { windowId } = await waitCutoverWorkspaceTab(workspace, [
    { roleId: role.id, state: "running" }
  ]);
  await withRolePageTarget(START_PAGE, mainWindowHandle, async () => {
    const site = await $("[data-workspace-start-custom-site]");
    await expect(site).toHaveText(expect.stringContaining(SITE_NAME));
    await site.click();
  });
  await waitFixtureEvent({ afterSequence: cursor, kind: "session", roleId: SITE_FIXTURE_ID });

  const before = await electronDesktopE2eWorkspaceWebRuntime(windowId);
  const inChrome = (action: () => Promise<void>): Promise<void> =>
    withRolePageTarget(before.web.chromeShellUrl, mainWindowHandle, action);
  await inChrome(async () => {
    await $("#find").waitForEnabled({ timeout: 10_000 });
    await $("#find").click();
    await $("#find-text").waitForDisplayed({ timeout: 10_000 });
    await $("#find-text").setValue("Runtime QA");
    await browser.waitUntil(async () => /^1\D+\d+$/u.test(await $("#find-status").getText()), {
      timeout: 10_000, timeoutMsg: "Find in page did not report its match"
    });
    await $("#find-close").click();
    await $("#cell").click();
  });
  const width = async (): Promise<number> =>
    (await electronDesktopE2eWorkspaceWebRuntime(windowId)).web.slotBounds.width;
  await browser.waitUntil(async () => await width() > before.web.slotBounds.width * 1.5, {
    timeout: 10_000, timeoutMsg: "The website cell was not enlarged"
  });
  expect((await findCutoverWorkspace(WORKSPACE_NAME)).slots.map((slot) => slot.rect))
    .toEqual(workspace.slots.map((slot) => slot.rect));
  await inChrome(async () => await $("#cell").click());
  await browser.waitUntil(async () => await width() === before.web.slotBounds.width, {
    timeout: 10_000, timeoutMsg: "The website cell was not restored"
  });
}

describe("Chromium daily tools", () => {
  it("organizes roles, limits and shares a macro, restores data, and enlarges a cell", async () => {
    const { mainWindowHandle } = await prepareWorkspaceCutover();
    const phase = requiredCutoverEnvironment("RION_STUDIO_E2E_PHASE");
    if (phase === "chromium-daily-tools-seed") {
      const role = await organizeRoles();
      await restoreWindowAfterMakingRoom();
      const macro = await runAndShareMacro(role);
      await restoreDeletedMacro(macro);
      await setDesktopPreferences();
      await leaveSettings();
      await useWebsiteCell(role, mainWindowHandle);
      return;
    }
    if (phase !== "chromium-daily-tools-restart") {
      throw new Error(`Unexpected daily tools phase ${phase}`);
    }
    const role = await findCutoverRole(TAGGED_ROLE);
    expect(role).toEqual(expect.objectContaining({ notes: ROLE_NOTES, tags: [ROLE_TAG] }));
    const [macro] = await findMacros(MACRO_NAME);
    expect(macro?.repeat).toEqual(expect.objectContaining({ maxIterations: 2 }));
    await verifyDesktopPreferences();
    await openSettingsSection("Data transfer", "data");
    await $("[data-testid='data-backups']").$("p*=At start").waitForExist({ timeout: 10_000 });
    await $("[data-testid='data-backups']").$("p*=Manual").waitForExist({ timeout: 10_000 });
  });
});
