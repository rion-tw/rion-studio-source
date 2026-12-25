// @vitest-environment jsdom

import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ConfirmationProvider } from "../src/renderer/src/components/ConfirmationDialog";
import { ChromeProfileImportFlow } from "../src/renderer/src/features/settings/ChromeProfileImportFlow";
import { chromeImportFailureReason } from "../src/renderer/src/features/settings/chromeProfileImportFailure";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import ja from "../src/renderer/src/i18n/ja.json";
import zhCN from "../src/renderer/src/i18n/zh-CN.json";
import zhTW from "../src/renderer/src/i18n/zh-TW.json";
import type {
  ChromeProfileImportResult,
  Game,
  Role
} from "../src/shared/types";

const t: Translator = (key) => en[key] ?? key;

beforeAll(() => {
  if (!("PointerEvent" in window)) {
    Object.defineProperty(window, "PointerEvent", {
      configurable: true,
      value: MouseEvent
    });
  }
  Object.defineProperties(HTMLElement.prototype, {
    hasPointerCapture: { configurable: true, value: () => false },
    releasePointerCapture: { configurable: true, value: () => undefined },
    scrollIntoView: { configurable: true, value: () => undefined },
    setPointerCapture: { configurable: true, value: () => undefined }
  });
  Object.defineProperties(HTMLDialogElement.prototype, {
    close: {
      configurable: true,
      value: function close(this: HTMLDialogElement): void { this.removeAttribute("open"); }
    },
    showModal: {
      configurable: true,
      value: function showModal(this: HTMLDialogElement): void { this.setAttribute("open", ""); }
    }
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "rionStudio");
});

describe("Chrome profile import flow", () => {
  it("keeps manual profile choices across role snapshots and a Chrome quit refresh", async () => {
    const user = userEvent.setup();
    const game = { id: "game-1", source: "custom", name: "Example", defaultLaunchUrl: "https://e.test",
      createdAt: "", updatedAt: "" } as Game;
    const role = { id: "role-1", gameId: "game-1", name: "Main", launchUrl: "https://e.test", notes: "",
      createdAt: "", updatedAt: "" } as Role;
    const profiles = [{ id: "Default", directoryName: "Default", name: "Main" },
      { id: "P1", directoryName: "Profile 1", name: "Alt" }];
    installApi({
      previewChromeProfileImport: vi.fn().mockResolvedValue({ importId: "i1", sourceLabel: "x", sourceInUse: true, profiles }),
      requestChromeQuitForImport: vi.fn().mockResolvedValue({ importId: "i1", sourceLabel: "x", sourceInUse: false, profiles }),
      discardChromeProfileImport: vi.fn().mockResolvedValue(undefined)
    });
    const ui = (roles: Role[]) => (
      <ConfirmationProvider>
        <ChromeProfileImportFlow games={[game]} roles={roles} t={t} onError={vi.fn()} />
      </ConfirmationProvider>
    );
    const choices = () => ({
      main: screen.getByRole("checkbox", { name: /Main/ }).getAttribute("aria-checked"),
      alt: screen.getByRole("checkbox", { name: /Alt/ }).getAttribute("aria-checked")
    });
    const { rerender } = render(ui([role]));
    await user.click(screen.getByRole("button", { name: "Import from Chrome" }));
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Choose Chrome folder" }));
    await user.click(screen.getByRole("combobox", { name: "Game" }));
    await user.click(screen.getByRole("option", { name: "Example" }));
    expect(choices()).toEqual({ main: "true", alt: "false" });
    await user.click(screen.getByRole("checkbox", { name: /Main/ }));
    await user.click(screen.getByRole("checkbox", { name: /Alt/ }));

    rerender(ui([{ ...role }]));
    expect(choices()).toEqual({ main: "false", alt: "true" });
    await user.click(screen.getByRole("button", { name: "Close all Chrome" }));
    await user.click(within(screen.getByRole("dialog", { name: "Close all Chrome windows?" }))
      .getByRole("button", { name: "Close all Chrome" }));
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Close all Chrome" })).toBeNull());
    expect(choices()).toEqual({ main: "false", alt: "true" });
  });

  it("lets only one of two same-named profiles replace a role", async () => {
    const user = userEvent.setup();
    const game = { id: "game-1", source: "custom", name: "Example", defaultLaunchUrl: "https://e.test",
      createdAt: "", updatedAt: "" } as Game;
    const role = { id: "role-1", gameId: "game-1", name: "Main", launchUrl: "https://e.test", notes: "",
      createdAt: "", updatedAt: "" } as Role;
    installApi({
      previewChromeProfileImport: vi.fn().mockResolvedValue({ importId: "i1", sourceLabel: "x", sourceInUse: false,
        profiles: [{ id: "Default", directoryName: "Default", name: "Main" },
          { id: "P1", directoryName: "Profile 1", name: "main" }] }),
      discardChromeProfileImport: vi.fn().mockResolvedValue(undefined)
    });
    render(
      <ConfirmationProvider>
        <ChromeProfileImportFlow games={[game]} roles={[role]} t={t} onError={vi.fn()} />
      </ConfirmationProvider>
    );
    await user.click(screen.getByRole("button", { name: "Import from Chrome" }));
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Choose Chrome folder" }));
    await user.click(screen.getByRole("combobox", { name: "Game" }));
    await user.click(screen.getByRole("option", { name: "Example" }));
    for (const profile of screen.getAllByRole("checkbox")) await user.click(profile);

    const replaceOption = (profile: string): HTMLOptionElement =>
      within(screen.getByRole("combobox", { name: new RegExp(`^${profile} `) }))
        .getByRole("option", { name: /Replace/ });
    await user.selectOptions(screen.getByRole("combobox", { name: /^Main / }), "replace:role-1");
    expect(replaceOption("Main").disabled).toBe(false);
    expect(replaceOption("main").disabled).toBe(true);
    await user.selectOptions(screen.getByRole("combobox", { name: /^Main / }), "copy");
    expect(replaceOption("main").disabled).toBe(false);
  });

  it("requires fresh explicit consent and handles directory cancellation", async () => {
    const user = userEvent.setup();
    const previewChromeProfileImport = vi.fn().mockResolvedValue(null);
    installApi({ previewChromeProfileImport });
    renderFlow();

    await user.click(screen.getByRole("button", { name: "Import from Chrome" }));
    const checkbox = screen.getByRole("checkbox");
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    expect((screen.getByRole("button", { name: "Choose Chrome folder" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(checkbox);
    await user.click(screen.getByRole("button", { name: "Choose Chrome folder" }));
    expect(previewChromeProfileImport).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Import from Chrome" }));
    expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("false");
  });

  it("renders import dialogs directly under the document body", async () => {
    const user = userEvent.setup();
    installApi({});
    renderFlow();

    await user.click(screen.getByRole("button", { name: "Import from Chrome" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.parentElement).toBe(document.body);
  });

  it("opens as a native modal whose select list stays inside it", async () => {
    const user = userEvent.setup();
    installApi({ previewChromeProfileImport: vi.fn().mockResolvedValue(preview(false)) });
    renderFlow();
    await openPreview(user);

    const dialog = screen.getByRole("dialog", { name: en["settings.chromeImportTitle"] });
    expect(dialog.tagName).toBe("DIALOG");
    expect(dialog.hasAttribute("open")).toBe(true);
    await user.click(screen.getByRole("combobox", { name: "Game" }));
    // Everything outside an open native modal is inert and could not be clicked.
    expect(dialog.contains(screen.getByRole("option", { name: "Example" }))).toBe(true);
  });

  it("blocks apply while Chrome is running and confirms a graceful quit", async () => {
    const user = userEvent.setup();
    const requestChromeQuitForImport = vi.fn().mockResolvedValue(preview(false));
    installApi({
      previewChromeProfileImport: vi.fn().mockResolvedValue(preview(true)),
      requestChromeQuitForImport
    });
    renderFlow();
    await openPreview(user);

    expect(screen.getByText(/Preview is available, but applying is blocked/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close all Chrome" }));
    expect(screen.getByText("Close all Chrome windows?")).toBeTruthy();
    await user.click(within(screen.getByRole("dialog", { name: "Close all Chrome windows?" })).getByRole("button", { name: "Close all Chrome" }));
    expect(requestChromeQuitForImport).toHaveBeenCalledWith("import-1");
  });

  it("preselects an exact role match, confirms once, and shows progress and results", async () => {
    const user = userEvent.setup();
    const applyChromeProfileImport = vi.fn().mockResolvedValue({
      importId: "import-1",
      items: [{
        profileId: "Default",
        roleId: "role-1",
        roleName: "Main",
        status: "imported",
        authState: "notApplicable",
        cookieCount: 3,
        localStorageCount: 2,
        unsupported: {
          partitionedCookieCount: 1,
          appBoundCookieCount: 0,
          decryptFailureCount: 0,
          storageReadFailureCount: 0
        },
        warnings: ["COOKIE_PARTITIONED_UNSUPPORTED"]
      }]
    });
    installApi({
      previewChromeProfileImport: vi.fn().mockResolvedValue(preview(false)),
      applyChromeProfileImport
    });
    renderFlow([role]);
    await openPreview(user);

    await user.click(screen.getByRole("combobox", { name: "Game" }));
    await user.click(screen.getByRole("option", { name: "Example" }));
    expect(screen.getByRole("checkbox", { name: /Main/ }).getAttribute("aria-checked")).toBe("true");
    const apply = screen.getByRole("button", { name: "Apply import" });
    expect((apply as HTMLButtonElement).disabled).toBe(false);

    await user.click(apply);
    expect(screen.getByText("Replace selected role sessions?")).toBeTruthy();
    await user.click(within(screen.getByRole("dialog", { name: "Replace selected role sessions?" })).getByRole("button", { name: "Apply import" }));

    expect(applyChromeProfileImport).toHaveBeenCalledWith({
      importId: "import-1",
      gameId: "game-1",
      consentAccepted: true,
      resolutions: [{ action: "replace", profileId: "Default", targetRoleId: "role-1" }]
    });
    expect(screen.getByText("3 cookies · 2 LocalStorage entries")).toBeTruthy();
    expect(screen.getByText(/1 partitioned/)).toBeTruthy();
    expect(screen.getByText("Partitioned cookies cannot be transferred to role sessions")).toBeTruthy();
  });

  it("shows a dedicated progress state and waits for a safe rollback when cancelled", async () => {
    const user = userEvent.setup();
    let finishApply: (result: ChromeProfileImportResult) => void = () => undefined;
    const applyChromeProfileImport = vi.fn().mockImplementation(
      () => new Promise<ChromeProfileImportResult>((resolve) => {
        finishApply = resolve;
      })
    );
    const discardChromeProfileImport = vi.fn().mockResolvedValue(undefined);
    installApi({
      previewChromeProfileImport: vi.fn().mockResolvedValue(preview(false)),
      applyChromeProfileImport,
      discardChromeProfileImport
    });
    renderFlow([role]);
    await openPreview(user);

    await user.click(screen.getByRole("combobox", { name: "Game" }));
    await user.click(screen.getByRole("option", { name: "Example" }));
    await user.click(screen.getByRole("button", { name: "Apply import" }));
    await user.click(within(screen.getByRole("dialog", { name: "Replace selected role sessions?" })).getByRole("button", { name: "Apply import" }));

    expect(await screen.findByRole("status")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("10");
    expect(screen.getByText(/multiple profiles can take a few minutes/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Apply import" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(discardChromeProfileImport).toHaveBeenCalledWith("import-1");
    expect(screen.getByRole("dialog", { name: "Chrome profile import" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancelling…" })).toBeTruthy();
    expect(screen.getByText(/safe rollback/)).toBeTruthy();

    await act(async () => {
      finishApply({
        importId: "import-1",
        items: []
      });
    });

    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("explains each failed profile with a localized reason and keeps unknown codes", async () => {
    const user = userEvent.setup();
    const failed = (profileId: string, roleName: string, errorCode?: string) => ({
      profileId,
      roleName,
      status: "failed" as const,
      authState: "notApplicable" as const,
      cookieCount: 0,
      localStorageCount: 0,
      unsupported: {
        partitionedCookieCount: 0,
        appBoundCookieCount: 0,
        decryptFailureCount: 0,
        storageReadFailureCount: 0
      },
      warnings: [],
      ...(errorCode ? { errorCode } : {})
    });
    installApi({
      previewChromeProfileImport: vi.fn().mockResolvedValue(preview(false)),
      applyChromeProfileImport: vi.fn().mockResolvedValue({
        importId: "import-1",
        items: [
          failed("Default", "Main", "SOURCE_CHANGED"),
          failed("P1", "Alt", "ROLE_BROWSER_DATA_IN_USE"),
          failed("P2", "Spare", "CHROME_PROFILE_IMPORT_FENCE_MISMATCH"),
          failed("P3", "Legacy")
        ]
      })
    });
    renderFlow([role]);
    await openPreview(user);
    await user.click(screen.getByRole("combobox", { name: "Game" }));
    await user.click(screen.getByRole("option", { name: "Example" }));
    await user.click(screen.getByRole("button", { name: "Apply import" }));
    await user.click(within(screen.getByRole("dialog", { name: "Replace selected role sessions?" }))
      .getByRole("button", { name: "Apply import" }));

    const reason = (roleName: string) =>
      within(screen.getByText(roleName).closest("[data-chrome-import-item]") as HTMLElement)
        .queryByRole("note")?.textContent ?? null;
    expect(reason("Main")).toBe(en["settings.chromeImportErrorSourceChanged"]);
    expect(reason("Alt")).toBe(en["settings.chromeImportErrorRoleInUse"]);
    expect(reason("Spare")).toBe(en["settings.chromeImportErrorUnknown"]
      .replace("{code}", "CHROME_PROFILE_IMPORT_FENCE_MISMATCH"));
    expect(reason("Legacy")).toBeNull();
    expect(screen.getAllByText("Failed")).toHaveLength(4);
  });

  it("localizes every Chrome import failure reason in each language", () => {
    const dictionaries = [en, zhTW, zhCN, ja] as Record<string, string>[];
    const codes = [
      "SOURCE_CHANGED",
      "CHROME_RUNNING",
      "ROLE_BROWSER_DATA_IN_USE",
      "ROLE_ALREADY_RUNNING",
      "ROLE_MUTATION_BLOCKED",
      "PROFILE_SESSION_EMPTY",
      "ROLE_TARGET_INVALID",
      "ROLE_CONFLICT_RESOLUTION_REQUIRED",
      "CORE_PLATFORM_FAILED"
    ];
    for (const dictionary of dictionaries) {
      const translate: Translator = (key) => dictionary[key] ?? `missing:${key}`;
      for (const code of codes) {
        const message = chromeImportFailureReason(code, translate);
        expect(message).not.toMatch(/^missing:/u);
        expect(message).not.toContain(code);
      }
      expect(chromeImportFailureReason("SOMETHING_NEW", translate)).toContain("SOMETHING_NEW");
      expect(chromeImportFailureReason(undefined, translate)).toBeNull();
    }
  });

  it("opens a needs-login role in the same managed session", async () => {
    const user = userEvent.setup();
    const launchRole = vi.fn().mockResolvedValue({});
    installApi({
      launchRole,
      previewChromeProfileImport: vi.fn().mockResolvedValue(preview(false)),
      applyChromeProfileImport: vi.fn().mockResolvedValue({
        importId: "import-1",
        items: [{
          profileId: "Default",
          roleId: "role-1",
          roleName: "Main",
          status: "needsLogin",
          authState: "notAuthenticated",
          cookieCount: 3,
          localStorageCount: 2,
          unsupported: {
            partitionedCookieCount: 0,
            appBoundCookieCount: 0,
            decryptFailureCount: 0,
            storageReadFailureCount: 0
          },
          warnings: []
        }]
      })
    });
    renderFlow([role]);
    await openPreview(user);
    await user.click(screen.getByRole("combobox", { name: "Game" }));
    await user.click(screen.getByRole("option", { name: "Example" }));
    await user.click(screen.getByRole("button", { name: "Apply import" }));
    await user.click(within(screen.getByRole("dialog", { name: "Replace selected role sessions?" })).getByRole("button", { name: "Apply import" }));
    await user.click(screen.getByRole("button", { name: "Open role to finish sign-in" }));
    expect(launchRole).toHaveBeenCalledWith("role-1");
  });
});

async function openPreview(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole("button", { name: "Import from Chrome" }));
  await user.click(screen.getByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: "Choose Chrome folder" }));
}

function installApi(overrides: Record<string, unknown>): void {
  Object.defineProperty(window, "rionStudio", {
    configurable: true,
    value: {
      previewChromeProfileImport: vi.fn().mockResolvedValue(null),
      requestChromeQuitForImport: vi.fn(),
      applyChromeProfileImport: vi.fn(),
      discardChromeProfileImport: vi.fn().mockResolvedValue(undefined),
      onChromeProfileImportProgress: vi.fn().mockReturnValue(() => undefined),
      ...overrides
    }
  });
}

function renderFlow(roles: Role[] = []): void {
  render(
    <ConfirmationProvider>
      <ChromeProfileImportFlow games={[game]} roles={roles} t={t} onError={vi.fn()} />
    </ConfirmationProvider>
  );
}

function preview(sourceInUse: boolean) {
  return {
    importId: "import-1",
    sourceLabel: "User Data",
    sourceInUse,
    profiles: [{ id: "Default", directoryName: "Default", name: "Main" }]
  };
}

const game: Game = {
  id: "game-1",
  source: "custom",
  name: "Example",
  defaultLaunchUrl: "https://example.test/play",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z"
};

const role: Role = {
  id: "role-1",
  gameId: game.id,
  name: "Main",
  launchUrl: game.defaultLaunchUrl,
  notes: "",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z"
};
