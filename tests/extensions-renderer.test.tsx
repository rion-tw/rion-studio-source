// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { ConfirmationProvider } from "../src/renderer/src/components/ConfirmationDialog";
import ExtensionsRoute from "../src/renderer/src/features/extensions/ExtensionsRoute";
import { formatExtensionBytes } from "../src/renderer/src/features/extensions/extensionSize";
import en from "../src/renderer/src/i18n/en.json";
import ja from "../src/renderer/src/i18n/ja.json";
import zhCN from "../src/renderer/src/i18n/zh-CN.json";
import zhTW from "../src/renderer/src/i18n/zh-TW.json";
import type { Translator } from "../src/renderer/src/i18n";
import type { RionStudioApi } from "../src/shared/api";
import type { ExtensionLoadOutcomeRecord, ExtensionSnapshotRecord } from "../src/shared/generated";
import type { Role } from "../src/shared/types";

const t: Translator = key => en[key];
const id = "a".repeat(32);
const role = { id: "role", name: "Role A" } as Role;
const original: ExtensionSnapshotRecord = {
  revision: 3,
  installed: [{
    id,
    name: "Fixture",
    version: "1.0",
    description: "A useful fixture extension.",
    iconDataUrl: "data:image/png;base64,iVBORw0KGgo=",
    sizeBytes: 2_048,
    sha256: "0".repeat(64),
    directory: "/managed",
    permissions: ["https://example.com/*"],
    enabledRoleIds: [role.id],
    applyToAllRoles: false,
    removed: false
  }],
  roles: [{ roleId: role.id, leaseId: "lease", extensionIds: [id], status: "loaded", outcomes: [{ extensionId: id, status: "loaded" }] }]
};
afterEach(cleanup);
class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
beforeAll(() => {
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, writable: true, value: ResizeObserverStub });
  Object.defineProperties(HTMLDialogElement.prototype, {
    close: { configurable: true, value: function close(this: HTMLDialogElement): void { this.removeAttribute("open"); } },
    showModal: { configurable: true, value: function showModal(this: HTMLDialogElement): void { this.setAttribute("open", ""); } }
  });
});

type RouteProps = ComponentProps<typeof ExtensionsRoute>;
let updateProps: ((next: Partial<RouteProps>) => void) | null = null;
function Host({ initial }: { initial: RouteProps }) {
  const [props, setProps] = useState(initial);
  updateProps = next => setProps(previous => ({ ...previous, ...next }));
  return <ConfirmationProvider><ExtensionsRoute {...props} /></ConfirmationProvider>;
}
function mount(props: RouteProps, initialPath = "/extensions") {
  const router = createMemoryRouter([{ path: "/extensions/*", element: <Host initial={props} /> }], { initialEntries: [initialPath] });
  render(<RouterProvider router={router} />);
  return { router, update: (next: Partial<RouteProps>) => act(async () => updateProps?.(next)) };
}
const confirmation = () => within(document.querySelector("dialog[open]") as HTMLElement);

it("defines permanent and transient package failures in all four languages", () => {
  const permanentKeys = [
    "extensions.packageTooLarge",
    "extensions.unpackedTooLarge",
    "extensions.signatureInvalid",
    "extensions.manifestUnsupported"
  ] as const;
  for (const messages of [en, zhTW, zhCN, ja]) {
    expect(messages["extensions.storeUnavailable"]).toMatch(/try again|請重試|请重试|もう一度/);
    for (const key of permanentKeys) {
      expect(messages[key]).not.toMatch(/try again|請重試|请重试|もう一度/);
    }
  }
});

it("distinguishes pending configuration from the live lease and ignores stale snapshots", async () => {
  let publish!: (snapshot: ExtensionSnapshotRecord) => void;
  const invoke = vi.fn(async () => ({ snapshot: original, lease: null, prepared: null }));
  window.rionStudio = { extensions: invoke, extensionStore: vi.fn(async () => ({})), onExtensionsChanged: (listener: typeof publish) => { publish = listener; return () => undefined; }, onExtensionStoreChanged: () => () => undefined } as unknown as RionStudioApi;
  const user = userEvent.setup();
  mount({ language: "en", roles: [role], t });
  await screen.findByText("Fixture");
  await act(async () => publish({ ...original, revision: 2, installed: [] }));
  expect(screen.getByText("Fixture")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Manage" }));
  expect(screen.getByText("Loaded")).toBeTruthy();
  await user.click(screen.getByRole("checkbox"));
  expect(screen.getByText("Pending next launch")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(invoke).toHaveBeenLastCalledWith({ type: "configure", id, roleIds: [], applyToAllRoles: false });
});

it("opens an extension only for the running roles that loaded it", async () => {
  let publish!: (snapshot: ExtensionSnapshotRecord) => void;
  const openExtensionPage = vi.fn(async () => undefined);
  const snapshot = { ...original, installed: [{ ...original.installed[0], pages: { action: true, options: true } }] };
  window.rionStudio = { extensions: vi.fn(async () => ({ snapshot })), extensionStore: vi.fn(async () => ({})), openExtensionPage,
    onExtensionsChanged: (listener: typeof publish) => { publish = listener; return () => undefined; }, onExtensionStoreChanged: () => () => undefined } as unknown as RionStudioApi;
  const user = userEvent.setup();
  mount({ language: "en", roles: [role, { id: "idle", name: "Role B" } as Role], t }, `/extensions/${id}/edit`);
  await user.click(await screen.findByRole("button", { name: "Open: Role A" }));
  expect(openExtensionPage).toHaveBeenLastCalledWith({ extensionId: id, page: "action", roleId: "role" });
  expect(screen.queryByRole("button", { name: "Open: Role B" })).toBeNull();
  openExtensionPage.mockRejectedValueOnce(Object.assign(new Error(), { code: "EXTENSIONS_ROLE_NOT_RUNNING" }));
  await user.click(screen.getByRole("button", { name: "Settings: Role A" }));
  expect(openExtensionPage).toHaveBeenLastCalledWith({ extensionId: id, page: "options", roleId: "role" });
  expect((await screen.findByRole("alert")).textContent).toBe("This role is no longer running.");
  await act(async () => publish({ ...snapshot, revision: 4, roles: [{ ...original.roles[0], status: "failed", outcomes: [{ extensionId: id, status: "failed" }] }] }));
  expect(screen.queryByRole("button", { name: "Settings: Role A" })).toBeNull();
  expect(screen.getByText("No running role uses this extension. Start one, then open it here.")).toBeTruthy();
  await act(async () => publish({ ...snapshot, revision: 5, installed: [{ ...original.installed[0], pages: { action: false, options: false } }] }));
  expect(screen.queryByText("Open the extension")).toBeNull();
});

it("retains an actionable removal tombstone instead of offering a duplicate installation", async () => {
  const snapshot = { ...original, roles: [], installed: [{ ...original.installed[0], removed: true, enabledRoleIds: [] }] };
  const invoke = vi.fn(async () => ({ snapshot, lease: null, prepared: null }));
  window.rionStudio = { extensions: invoke, extensionStore: vi.fn(async () => ({})), onExtensionsChanged: () => () => undefined, onExtensionStoreChanged: () => () => undefined } as unknown as RionStudioApi;
  const user = userEvent.setup();
  mount({ language: "en", roles: [role], t });
  await screen.findByText("Removal pending");
  await user.click(screen.getByRole("button", { name: "Retry removal" }));
  expect(screen.getByRole("heading", { level: 1, name: "Confirm removal" })).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Back to extensions" }));
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Retry removal" }));
  await user.click(screen.getByRole("button", { name: "Retry removal" }));
  await user.click(screen.getByRole("button", { name: "Confirm removal" }));
  expect(invoke).toHaveBeenLastCalledWith({ type: "remove", id });
  await screen.findByRole("button", { name: "Retry removal" });
});

function fixture(snapshot = original) {
  let publish!: (snapshot: ExtensionSnapshotRecord) => void;
  let storePublish!: (store: import("../src/shared/extensions").ExtensionStoreState) => void;
  const invoke = vi.fn(async (_input: unknown) => ({ snapshot, lease: null, prepared: null as null | { operationId: string; package: typeof original.installed[0] } }));
  const store = { url: "https://chromewebstore.google.com/", extensionId: id, canGoBack: false, canGoForward: false, loading: false, failed: false };
  const extensionStore = vi.fn(async () => store);
  window.rionStudio = { extensions: invoke, extensionStore, onExtensionsChanged: (listener: typeof publish) => { publish = listener; return () => undefined; }, onExtensionStoreChanged: (listener: typeof storePublish) => { storePublish = listener; return () => undefined; } } as unknown as RionStudioApi;
  return { invoke, extensionStore, publish: (next: ExtensionSnapshotRecord) => publish(next), showStore: () => storePublish(store) };
}

it("searches normalized names and IDs and distinguishes no matches from an empty catalogue", async () => {
  fixture();
  const user = userEvent.setup();
  mount({ language: "en", roles: [role], t });
  await screen.findByText("Fixture");
  const search = screen.getByRole("textbox", { name: "Search extensions" });
  await user.type(search, "  FIXTURE  ");
  expect(screen.getByText("Fixture")).toBeTruthy();
  await user.clear(search);
  await user.type(search, "zzzz");
  expect(screen.getByText("No matching extensions")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Clear search" }));
  expect(screen.getByText("Fixture")).toBeTruthy();
});

it("renders installed metadata in equal-height three-column cards with graceful fallbacks", async () => {
  const fallbackId = "b".repeat(32);
  const snapshot: ExtensionSnapshotRecord = {
    ...original,
    roles: [{ ...original.roles[0], status: "failed", outcomes: [{ extensionId: id, status: "failed" }] }],
    installed: [
      original.installed[0],
      { ...original.installed[0], id: fallbackId, name: "Legacy fixture", description: undefined, iconDataUrl: undefined, sizeBytes: undefined },
      { ...original.installed[0], id: "c".repeat(32), name: "Long fixture name that must remain contained inside its card" }
    ]
  };
  fixture(snapshot);
  mount({ language: "en", roles: [role], t });

  const list = await screen.findByRole("list", { name: "Installed" });
  expect(list.className).toContain("collection-grid-extensions");
  expect(list.className).toContain("auto-rows-fr");
  const cards = list.querySelectorAll("[data-extension-id]");
  expect(cards).toHaveLength(3);

  const metadataCard = cards[0] as HTMLElement;
  expect(metadataCard.firstElementChild?.className).toContain("h-full");
  expect(within(metadataCard).getByText("A useful fixture extension.")).toBeTruthy();
  expect(within(metadataCard).getByText("2 KB")).toBeTruthy();
  expect(within(metadataCard).getByText(id).getAttribute("title")).toBe(id);
  expect(within(metadataCard).getByText("Load failed")).toBeTruthy();
  expect(metadataCard.querySelector("img")?.getAttribute("src")).toBe(original.installed[0].iconDataUrl);
  expect(metadataCard.querySelector("img")?.className).toContain("object-contain");
  expect(metadataCard.querySelector("img")?.parentElement?.className).not.toContain("glass-control");

  const fallbackCard = cards[1] as HTMLElement;
  expect(within(fallbackCard).getByText("No description provided.")).toBeTruthy();
  expect(within(fallbackCard).getByText("Unavailable")).toBeTruthy();
  expect(fallbackCard.querySelector("img")).toBeNull();
  expect(within(fallbackCard).getByRole("button", { name: "Manage" })).toBeTruthy();

  const longContentCard = cards[2] as HTMLElement;
  expect(longContentCard.querySelector("h2")?.className).toContain("truncate");
  expect(longContentCard.querySelector("[data-extension-description]")?.className).toContain("line-clamp-2");
  expect(longContentCard.querySelector("[data-extension-record-id]")?.className).toContain("truncate");
});

it("labels each extension on a shared Role with its own outcome, never a neighbour's", async () => {
  const blocked = "b".repeat(32);
  const skipped = "c".repeat(32);
  const lease = (revision: number, status: string, outcomes: ExtensionLoadOutcomeRecord[]): ExtensionSnapshotRecord => ({
    revision,
    installed: [[id, "Healthy"], [blocked, "Blocked"], [skipped, "Skipped"]].map(([extensionId, name]) =>
      ({ ...original.installed[0], id: extensionId, name })),
    roles: [{ roleId: role.id, leaseId: "lease", extensionIds: [id, blocked, skipped], status, outcomes }]
  });
  const f = fixture(lease(3, "degraded", [
    { extensionId: id, status: "loaded" },
    { extensionId: blocked, status: "degraded" },
    { extensionId: skipped, status: "loaded" }
  ]));
  const { router } = mount({ language: "en", roles: [role], t });
  const list = await screen.findByRole("list", { name: "Installed" });
  const card = (extensionId: string) => within(list.querySelector(`[data-extension-id="${extensionId}"]`) as HTMLElement);
  expect(card(id).queryByText("Limited compatibility")).toBeNull();
  expect(card(blocked).getByText("Limited compatibility")).toBeTruthy();
  expect(card(skipped).queryByText("Limited compatibility")).toBeNull();

  // An attributed stop fails only that package; one never attempted gets no terminal.
  await act(async () => f.publish(lease(4, "indeterminate", [
    { extensionId: id, status: "loaded" },
    { extensionId: blocked, status: "indeterminate" }
  ])));
  expect(card(id).queryByText("Load failed")).toBeNull();
  expect(card(blocked).getByText("Load failed")).toBeTruthy();
  expect(card(skipped).queryByText("Load failed")).toBeNull();

  await act(async () => { await router.navigate(`/extensions/${id}/edit`); });
  expect(await screen.findByText("Loaded")).toBeTruthy();
  expect(screen.queryByText("Load failed")).toBeNull();
  await act(async () => { await router.navigate(`/extensions/${blocked}/edit`); });
  expect(await screen.findAllByText("Load failed")).toHaveLength(2);
  expect(screen.queryByText("Loaded")).toBeNull();
  await act(async () => { await router.navigate(`/extensions/${skipped}/edit`); });
  expect(await screen.findByRole("heading", { level: 1, name: "Manage extension" })).toBeTruthy();
  expect(screen.queryByText("Loaded")).toBeNull();
  expect(screen.queryByText("Load failed")).toBeNull();
});

it("formats installed bytes as localized tabular B, KB, and MB values", () => {
  expect(formatExtensionBytes(512, "en")).toBe("512 B");
  expect(formatExtensionBytes(1_536, "en")).toBe("1.5 KB");
  expect(formatExtensionBytes(2 * 1_024 ** 2, "en")).toBe("2 MB");
  expect(formatExtensionBytes(1_536, "zh-TW")).toBe("1.5 KB");
});

it("preserves selected-role drafts across scope changes and applies select-all beyond the search filter", async () => {
  const f = fixture();
  const user = userEvent.setup();
  mount({ language: "en", roles: [role, { ...role, id: "other", name: "Other" }], t });
  await user.click(await screen.findByRole("button", { name: "Manage" }));
  const editor = within(document.querySelector("#app-editor-form") as HTMLElement);
  expect(editor.getByRole("heading", { level: 1, name: "Manage extension" })).toBeTruthy();
  await user.click(editor.getByRole("button", { name: "All roles" }));
  expect(editor.getByRole("checkbox", { name: "Other" }).getAttribute("data-state")).toBe("checked");
  await user.click(editor.getByRole("button", { name: "Selected roles" }));
  expect(editor.getByRole("checkbox", { name: "Other" }).getAttribute("data-state")).toBe("unchecked");
  await user.type(editor.getByRole("textbox", { name: "Search roles" }), "Role A");
  await user.click(editor.getByRole("button", { name: "Select all current roles" }));
  await user.click(editor.getByRole("button", { name: "Save" }));
  expect(f.invoke).toHaveBeenLastCalledWith({ type: "configure", id, roleIds: ["role", "other"], applyToAllRoles: false });
});

it("restores all current roles when a saved all-role rule switches to selected roles", async () => {
  const f = fixture({ ...original, installed: [{ ...original.installed[0], applyToAllRoles: true, enabledRoleIds: [] }] });
  const user = userEvent.setup();
  mount({ language: "en", roles: [role], t });
  await user.click(await screen.findByRole("button", { name: "Manage" }));
  await user.click(screen.getByRole("button", { name: "Selected roles" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(f.invoke).toHaveBeenLastCalledWith({ type: "configure", id, roleIds: [role.id], applyToAllRoles: false });
  expect(await screen.findByRole("button", { name: "Manage" })).toBe(document.activeElement);
});

it("preserves the draft after cancelled removal or failed save and returns focus to the card", async () => {
  const f = fixture();
  const user = userEvent.setup();
  mount({ language: "en", roles: [role], t });
  await user.click(await screen.findByRole("button", { name: "Manage" }));
  await user.click(screen.getByRole("button", { name: "Remove" }));
  expect(confirmation().getByText('Remove "Fixture"?')).toBeTruthy();
  confirmation().getByRole("button", { name: "Cancel" }).focus();
  await user.keyboard("{Escape}");
  expect(document.querySelector("#app-editor-form")).toBeTruthy();
  await user.click(confirmation().getByRole("button", { name: "Cancel" }));
  expect(document.querySelector("dialog[open]")).toBeNull();
  await user.click(screen.getByRole("checkbox", { name: "Role A" }));
  await user.click(screen.getByRole("button", { name: "Remove" }));
  await user.click(confirmation().getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("checkbox", { name: "Role A" }).getAttribute("data-state")).toBe("unchecked");
  f.invoke.mockRejectedValueOnce(new Error("write failure"));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(within(document.querySelector("#app-editor-form") as HTMLElement).getByRole("alert")).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "Role A" }).getAttribute("data-state")).toBe("unchecked");
  await user.keyboard("{Escape}");
  await user.click(confirmation().getByRole("button", { name: "Discard changes" }));
  const manage = await screen.findByRole("button", { name: "Manage" });
  expect(document.activeElement).toBe(manage);
});

it("removes an extension after confirmation and returns to the list", async () => {
  const f = fixture();
  const user = userEvent.setup();
  mount({ language: "en", roles: [role], t });
  await user.click(await screen.findByRole("button", { name: "Manage" }));
  await user.click(screen.getByRole("button", { name: "Remove" }));
  f.invoke.mockResolvedValueOnce({ snapshot: { ...original, revision: 4, installed: [] }, lease: null, prepared: null });
  await user.click(confirmation().getByRole("button", { name: "Confirm removal" }));
  expect(f.invoke).toHaveBeenLastCalledWith({ type: "remove", id });
  expect(await screen.findByText("No extensions installed yet.")).toBeTruthy();
});

it("installs an all-role rule without existing roles and returns to an unfiltered list", async () => {
  const f = fixture();
  const user = userEvent.setup();
  const { router } = mount({ language: "en", roles: [], t });
  await screen.findByText("Fixture");
  await user.type(screen.getByRole("textbox", { name: "Search extensions" }), "absent");
  await user.click(screen.getByRole("button", { name: "Add extension" }));
  await act(async () => f.publish({ revision: 4, installed: [], roles: [] }));
  await act(async () => f.showStore());
  f.invoke.mockImplementationOnce(async () => ({ snapshot: { revision: 4, installed: [], roles: [] }, lease: null, prepared: { operationId: "prepared", package: original.installed[0] } }));
  await user.click(screen.getByRole("button", { name: "Install this extension" }));
  expect(f.extensionStore).toHaveBeenCalledWith({ action: "hide" });
  expect(await screen.findByRole("heading", { level: 1, name: "Install extension" })).toBeTruthy();
  expect(router.state.location.pathname).toBe("/extensions/install");
  expect(screen.getByText("Requested permissions").closest("details")?.open).toBe(true);
  await user.click(screen.getByRole("button", { name: "All roles" }));
  f.invoke.mockResolvedValueOnce({ snapshot: { ...original, revision: 5, installed: [{ ...original.installed[0], applyToAllRoles: true, enabledRoleIds: [] }] }, lease: null, prepared: null });
  await user.click(screen.getByRole("button", { name: "Confirm installation" }));
  expect(f.invoke.mock.calls.at(-1)?.[0]).toMatchObject({ type: "install", applyToAllRoles: true });
  expect(await screen.findByText("Fixture")).toBeTruthy();
  expect(document.querySelector("#app-editor-form")).toBeNull();
  expect((screen.getByRole("textbox", { name: "Search extensions" }) as HTMLInputElement).value).toBe("");
});

it("shows loading and initial failure without a false empty state", async () => {
  const f = fixture();
  let reject!: (reason: Error) => void;
  f.invoke.mockImplementationOnce(() => new Promise((_resolve, failure) => { reject = failure; }));
  mount({ language: "en", roles: [], t });
  expect(screen.getByRole("status").textContent).toBe("Loading…");
  expect(screen.queryByText("No extensions installed yet.")).toBeNull();
  await act(async () => reject(new Error("offline")));
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(screen.queryByText("No extensions installed yet.")).toBeNull();
});

it.each([
  ["EXTENSIONS_PACKAGE_TOO_LARGE", "128 MiB download limit"],
  ["EXTENSIONS_UNPACKED_TOO_LARGE", "512 MiB unpacked limit"],
  ["EXTENSIONS_SIGNATURE_INVALID", "signature"],
  ["EXTENSIONS_MANIFEST_UNSUPPORTED", "manifest is not supported"],
  ["EXTENSIONS_PACKAGE_FAILED", "could not be read or stored"],
  ["EXTENSIONS_CANCELLED", "installation was cancelled"]
])("localizes %s without retry guidance", async (code, expected) => {
  const f = fixture({ revision: 3, installed: [], roles: [] });
  const user = userEvent.setup();
  mount({ language: "en", roles: [], t });
  await screen.findByText("No extensions installed yet.");
  await user.click(screen.getAllByRole("button", { name: "Add extension" })[0]);
  await act(async () => f.showStore());
  f.invoke.mockRejectedValueOnce({
    code,
    message: "internal package detail"
  });
  await user.click(screen.getByRole("button", { name: "Install this extension" }));
  expect(screen.getByRole("alert").textContent).toContain(expected);
  expect(screen.getByRole("alert").textContent).not.toMatch(/try again/i);
});

it("offers retry only for a transient store failure", async () => {
  const f = fixture({ revision: 3, installed: [], roles: [] });
  const user = userEvent.setup();
  mount({ language: "en", roles: [], t });
  await screen.findByText("No extensions installed yet.");
  await user.click(screen.getAllByRole("button", { name: "Add extension" })[0]);
  await act(async () => f.showStore());
  f.invoke.mockRejectedValueOnce({
    code: "EXTENSIONS_STORE_UNAVAILABLE",
    message: "internal store detail"
  });
  await user.click(screen.getByRole("button", { name: "Install this extension" }));
  expect(screen.getByRole("alert").textContent).toBe(
    "The Chrome Web Store is temporarily unavailable. Please try again."
  );
});

it("cancels preparation and ignores its late result while preserving the list search", async () => {
  const f = fixture({ revision: 3, installed: [], roles: [] });
  const user = userEvent.setup();
  mount({ language: "en", roles: [], t });
  await screen.findByText("No extensions installed yet.");
  await user.type(screen.getByRole("textbox", { name: "Search extensions" }), "remember");
  await user.click(screen.getAllByRole("button", { name: "Add extension" })[0]);
  await act(async () => f.showStore());
  let finish!: (value: Awaited<ReturnType<typeof f.invoke>>) => void;
  f.invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await user.click(screen.getByRole("button", { name: "Install this extension" }));
  expect((screen.getByRole("button", { name: "Back to extensions" }) as HTMLButtonElement).disabled).toBe(true);
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await act(async () => finish({ snapshot: original, lease: null, prepared: { operationId: "late", package: original.installed[0] } }));
  expect(document.querySelector("#app-editor-form")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Back to extensions" }));
  expect((screen.getByRole("textbox", { name: "Search extensions" }) as HTMLInputElement).value).toBe("remember");
});

it("keeps navigation blocked after cancellation failure until Core acknowledges retry", async () => {
  const f = fixture({ revision: 3, installed: [], roles: [] });
  const user = userEvent.setup();
  mount({ language: "en", roles: [], t });
  await screen.findByText("No extensions installed yet.");
  await user.click(screen.getAllByRole("button", { name: "Add extension" })[0]);
  await act(async () => f.showStore());
  f.invoke.mockImplementationOnce(() => new Promise(() => undefined));
  await user.click(screen.getByRole("button", { name: "Install this extension" }));
  f.invoke.mockRejectedValueOnce(new Error("cancel failed"));
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect((screen.getByRole("button", { name: "Back to extensions" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("alert")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect((screen.getByRole("button", { name: "Back to extensions" }) as HTMLButtonElement).disabled).toBe(false);
  expect(f.invoke.mock.calls.at(-1)).toEqual(f.invoke.mock.calls.at(-2));
});

it("submits a save only once while pending and keeps the editor open until Core answers", async () => {
  const f = fixture();
  const user = userEvent.setup();
  mount({ language: "en", roles: [role], t });
  await user.click(await screen.findByRole("button", { name: "Manage" }));
  const save = screen.getByRole("button", { name: "Save" });
  let finish!: (value: Awaited<ReturnType<typeof f.invoke>>) => void;
  f.invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await user.dblClick(save);
  expect(f.invoke.mock.calls.filter(([input]) => (input as { type: string }).type === "configure")).toHaveLength(1);
  expect((screen.getByRole("button", { name: "Back to extensions" }) as HTMLButtonElement).disabled).toBe(true);
  await user.keyboard("{Escape}");
  expect(document.querySelector("#app-editor-form")).toBeTruthy();
  await act(async () => finish({ snapshot: original, lease: null, prepared: null }));
  expect(document.querySelector("#app-editor-form")).toBeNull();
  expect(await screen.findByRole("button", { name: "Manage" })).toBeTruthy();
});

it("opens a manage editor from its route and reports missing packages without a modal", async () => {
  fixture();
  const user = userEvent.setup();
  const { router } = mount({ language: "en", roles: [role], t }, `/extensions/${id}/edit`);
  expect(await screen.findByRole("heading", { level: 1, name: "Manage extension" })).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => { await router.navigate(`/extensions/${"c".repeat(32)}/edit`); });
  expect(await screen.findByText("Editor unavailable")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Back to extensions" }));
  expect(router.state.location.pathname).toBe("/extensions");
  await act(async () => { await router.navigate("/extensions/install"); });
  expect(router.state.location.pathname).toBe("/extensions");
});

it("passes the current app language when opening and updating the store", async () => {
  const f = fixture();
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, width: 600, height: 400 } as DOMRect);
  try {
    const user = userEvent.setup();
    const view = mount({ language: "zh-TW", roles: [], t });
    await user.click(screen.getByRole("button", { name: "Add extension" }));
    expect(f.extensionStore).toHaveBeenCalledWith(expect.objectContaining({ action: "show", language: "zh-TW" }));
    await view.update({ language: "ja" });
    expect(f.extensionStore).toHaveBeenLastCalledWith(expect.objectContaining({ action: "show", language: "ja" }));
  } finally { rect.mockRestore(); }
});

it("leaves the install editor even when Core rejects the cancellation", async () => {
  const f = fixture({ revision: 3, installed: [], roles: [] });
  const user = userEvent.setup();
  mount({ language: "en", roles: [], t });
  await screen.findByText("No extensions installed yet.");
  await user.click(screen.getAllByRole("button", { name: "Add extension" })[0]);
  await act(async () => f.showStore());
  f.invoke.mockResolvedValueOnce({
    snapshot: original,
    lease: null,
    prepared: { operationId: "op-1", package: original.installed[0] }
  });
  await user.click(screen.getByRole("button", { name: "Install this extension" }));
  // install() is fire-and-forget behind two awaits, so wait for the editor.
  await vi.waitFor(() => expect(document.querySelector("#app-editor-form")).not.toBeNull());

  // The install editor's Back action is its only exit, so a rejected cancel of
  // a stale or already-terminal operation must not trap the user inside it.
  f.invoke.mockRejectedValueOnce(new Error("cancel failed"));
  await user.click(within(
    document.querySelector("#app-editor-form") as HTMLElement
  ).getByRole("button", { name: en["extensions.cancel"] }));
  expect(document.querySelector("#app-editor-form")).toBeNull();
  expect(f.invoke.mock.calls.at(-1)?.[0]).toMatchObject({ type: "cancel" });
});

it("keeps the store usable when a preparation is superseded after the store hides", async () => {
  const f = fixture({ revision: 3, installed: [], roles: [] });
  const user = userEvent.setup();
  mount({ language: "en", roles: [], t });
  await screen.findByText("No extensions installed yet.");
  await user.click(screen.getAllByRole("button", { name: "Add extension" })[0]);
  await act(async () => f.showStore());

  // Cancel wins the race while the store is still hiding: the second latch
  // acquisition in install() must still be released, or every later action on
  // the route short-circuits on commandBusy and the page becomes inert.
  let hide!: () => void;
  f.invoke.mockResolvedValueOnce({
    snapshot: original,
    lease: null,
    prepared: { operationId: "op-2", package: original.installed[0] }
  });
  f.extensionStore.mockImplementationOnce(
    () => new Promise(resolve => { hide = () => resolve(undefined as never); })
  );
  await user.click(screen.getByRole("button", { name: "Install this extension" }));
  await vi.waitFor(() => expect(hide).toBeTypeOf("function"));
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await act(async () => { hide(); });

  expect(document.querySelector("#app-editor-form")).toBeNull();
  const back = await vi.waitFor(() => {
    const button = screen.getByRole("button", { name: "Back to extensions" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    return button;
  });
  await user.click(back);
  expect(screen.getByText("No extensions installed yet.")).toBeTruthy();
});

it("counts only current roles on an installed extension card", async () => {
  const deleted = ["deleted-1", "deleted-2"];
  const snapshot = { ...original, installed: [{ ...original.installed[0], enabledRoleIds: [role.id, ...deleted] }] };
  window.rionStudio = { extensions: vi.fn(async () => ({ snapshot, lease: null, prepared: null })), extensionStore: vi.fn(async () => ({})), onExtensionsChanged: () => () => undefined, onExtensionStoreChanged: () => () => undefined } as unknown as RionStudioApi;
  const { update } = mount({ language: "en", roles: [role], t });
  expect(await screen.findByText("1.0 · 1 role")).toBeTruthy();
  await update({ roles: [role, { ...role, id: deleted[0], name: "Role B" }] });
  expect(screen.getByText("1.0 · 2 roles")).toBeTruthy();
});

const storeState = {
  url: `https://chromewebstore.google.com/detail/x/${id}`, extensionId: id,
  canGoBack: false, canGoForward: false, loading: false, failed: false
};

it("cancels a prepared install that is left through the sidebar", async () => {
  let storePublish!: (state: unknown) => void;
  const commands: Array<{ type: string; operationId?: string }> = [];
  window.rionStudio = {
    extensions: vi.fn(async (input: { type: string; operationId?: string }) => {
      commands.push(input);
      return { snapshot: { ...original, installed: [] }, lease: null,
        prepared: input.type === "prepare" ? { operationId: input.operationId, package: original.installed[0] } : null };
    }),
    extensionStore: vi.fn(async () => storeState),
    onExtensionsChanged: () => () => undefined,
    onExtensionStoreChanged: (listener: typeof storePublish) => { storePublish = listener; return () => undefined; }
  } as unknown as RionStudioApi;
  const user = userEvent.setup();
  const { router } = mount({ language: "en", roles: [role], t }, "/extensions/store");
  await act(async () => storePublish(storeState));
  await user.click(await screen.findByRole("button", { name: en["extensions.install"] }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/extensions/install"));
  const prepared = commands.find((command) => command.type === "prepare")!.operationId;

  await act(async () => { await router.navigate("/extensions"); });

  expect(commands).toContainEqual({ type: "cancel", operationId: prepared });
});

it("drops a store error when returning to the installed list", async () => {
  let storePublish!: (state: unknown) => void;
  const otherStore = { ...storeState, extensionId: "c".repeat(32), url: `https://chromewebstore.google.com/detail/x/${"c".repeat(32)}` };
  window.rionStudio = {
    extensions: vi.fn(async (input: { type: string }) => {
      if (input.type === "prepare") throw new Error("The extension package signature could not be verified.");
      return { snapshot: original, lease: null, prepared: null };
    }),
    extensionStore: vi.fn(async () => otherStore),
    onExtensionsChanged: () => () => undefined,
    onExtensionStoreChanged: (listener: typeof storePublish) => { storePublish = listener; return () => undefined; }
  } as unknown as RionStudioApi;
  const user = userEvent.setup();
  mount({ language: "en", roles: [role], t }, "/extensions/store");
  await act(async () => storePublish(otherStore));
  await user.click(await screen.findByRole("button", { name: en["extensions.install"] }));
  await screen.findByRole("alert");

  await user.click(screen.getByRole("button", { name: en["extensions.returnToList"] }));
  await screen.findByText("Fixture");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("checks for updates and reports what happened", async () => {
  const { invoke } = fixture();
  const user = userEvent.setup();
  mount({ language: "en", roles: [role], t });
  const button = await screen.findByRole("button", { name: "Check for updates" });
  invoke.mockResolvedValueOnce({ snapshot: original, lease: null, prepared: null, update: { updatedIds: [], waitingIds: [], failedIds: [] } } as never);
  await user.click(button);
  expect(invoke).toHaveBeenLastCalledWith({ type: "update", operationId: expect.any(String), approvedId: undefined });
  expect((await screen.findByRole("status")).textContent).toBe("All extensions are up to date.");
  invoke.mockResolvedValueOnce({ snapshot: original, lease: null, prepared: null, update: { updatedIds: ["b"], waitingIds: [id], failedIds: [] } } as never);
  await user.click(button);
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Updated 1; waiting for approval 1; failed 0."));
  invoke.mockRejectedValueOnce({ code: "EXTENSIONS_UPDATE_RUNNING" });
  await user.click(button);
  expect((await screen.findByRole("alert")).textContent).toBe("Extensions are already being updated.");
  expect(screen.queryByRole("status")).toBeNull();
});

it("shows the new permissions of a waiting update before approving it", async () => {
  const waiting = { ...original, installed: [{ ...original.installed[0], pendingUpdate: { version: "2.0", addedPermissions: ["cookies", "https://ads.example/*"] } }] };
  const { invoke, publish } = fixture(waiting);
  const user = userEvent.setup();
  mount({ language: "en", roles: [role], t });
  await screen.findByText("Update needs approval");
  await user.click(screen.getByRole("button", { name: "Manage" }));
  expect(screen.getByText(/Version 2\.0 asks for new permissions/).nextElementSibling?.textContent).toBe("cookieshttps://ads.example/*");
  await user.click(screen.getByRole("button", { name: "Approve and update" }));
  expect(invoke).toHaveBeenLastCalledWith({ type: "update", operationId: expect.any(String), approvedId: id });
  await act(async () => publish({ ...original, revision: 9 }));
  expect(screen.queryByRole("button", { name: "Approve and update" })).toBeNull();
});

it("imports a chosen file through the confirmation page and returns to the list on cancel", async () => {
  const importedId = "d".repeat(32);
  const file = { ...original.installed[0], id: importedId, name: "My package", version: "2.0", imported: true, enabledRoleIds: [role.id] };
  const f = fixture({ ...original, installed: [{ ...file, version: "1.0" }] });
  const importExtension = vi.fn(async (operationId: string) => ({ snapshot: original, lease: null, prepared: { operationId, package: file } }) as never);
  importExtension.mockResolvedValueOnce(null as never);
  Object.assign(window.rionStudio, { importExtension });
  const user = userEvent.setup();
  const { router } = mount({ language: "en", roles: [role], t });
  await screen.findByText("Imported");
  // The store has no updates for a package it never delivered.
  expect(screen.queryByRole("button", { name: "Check for updates" })).toBeNull();

  await user.click(screen.getByRole("button", { name: "Import from file" }));
  expect(router.state.location.pathname).toBe("/extensions");
  expect(screen.queryByRole("alert")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Import from file" }));
  await screen.findByText(en["extensions.importWarning"]);
  expect(screen.getByText(/Version 2\.0 replaces the installed version 1\.0/)).toBeTruthy();
  expect(screen.getByRole("checkbox").getAttribute("aria-checked") ?? String((screen.getByRole("checkbox") as HTMLInputElement).checked)).toBe("true");
  const cancelled = importExtension.mock.calls[1][0];
  await user.click(screen.getAllByRole("button", { name: "Cancel" })[0]);
  expect(f.invoke).toHaveBeenLastCalledWith({ type: "cancel", operationId: cancelled });
  expect(router.state.location.pathname).toBe("/extensions");

  await user.click(screen.getByRole("button", { name: "Import from file" }));
  await user.click(await screen.findByRole("button", { name: "Confirm installation" }));
  expect(f.invoke).toHaveBeenLastCalledWith({ type: "install", operationId: importExtension.mock.calls[2][0], roleIds: [role.id], applyToAllRoles: false });
});

it("explains why a file cannot be imported", async () => {
  fixture();
  const importExtension = vi.fn(async () => { throw Object.assign(new Error(), { code: "EXTENSIONS_IMPORT_CONFLICT" }); });
  Object.assign(window.rionStudio, { importExtension });
  const user = userEvent.setup();
  mount({ language: "en", roles: [role], t });
  await user.click(await screen.findByRole("button", { name: "Import from file" }));
  expect((await screen.findByRole("alert")).textContent).toBe(en["extensions.importConflict"]);
  expect((screen.getByRole("button", { name: "Import from file" }) as HTMLButtonElement).disabled).toBe(false);
});
