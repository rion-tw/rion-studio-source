// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ConfirmationProvider } from "../src/renderer/src/components/ConfirmationDialog";
import GameEditorRoute from "../src/renderer/src/features/games/GameModal";
import GamesRoute from "../src/renderer/src/features/games/GamesRoute";
import type { Translator } from "../src/renderer/src/i18n";
import { createGameCoverImageDataUrl } from "../src/renderer/src/features/games/gameCover";
import en from "../src/renderer/src/i18n/en.json";
import type { Game } from "../src/shared/types";

const { processedCover } = vi.hoisted(() => ({
  processedCover: "data:image/webp;base64,UFJPQ0VTU0VE"
}));

vi.mock("../src/renderer/src/features/games/gameCover", () => ({
  createGameCoverImageDataUrl: vi.fn().mockResolvedValue(processedCover)
}));

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class ResizeObserver {
    disconnect(): void {}
    observe(): void {}
    unobserve(): void {}
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("games cover UI", () => {
  it("edits a custom game through the labeled name input", async () => {
    const user = userEvent.setup();
    const customGame = game({ id: "game-1", name: "Custom game" });
    const onSave = vi.fn().mockResolvedValue(undefined);
    const router = createMemoryRouter([{
      path: "/games/:id/edit",
      element: <ConfirmationProvider><GameEditorRoute
        games={[customGame]}
        isSaving={false}
        t={t}
        onError={vi.fn()}
        onReset={vi.fn()}
        onSave={onSave}
      /></ConfirmationProvider>
    }], { initialEntries: ["/games/game-1/edit"] });

    const { container } = render(<RouterProvider router={router} />);
    const name = screen.getByRole("textbox", { name: "Game name" }) as HTMLInputElement;

    expect(screen.getByRole("heading", { level: 1, name: "Edit Game" })).toBeTruthy();
    expect(container.querySelector("[contenteditable]")).toBeNull();
    expect(name.value).toBe("Custom game");
    expect(name.name).toBe("name");
    expect(name.maxLength).toBe(80);
    expect(screen.getByText("Use a recognizable name for this game's launch defaults.")).toBeTruthy();
    await user.clear(name);
    await user.type(name, "Renamed game");
    fireEvent.submit(name.closest("form")!);

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: "Renamed game" })));
  });

  it("stops previewing a saved custom icon and cover once they are removed", () => {
    const savedIcon = "data:image/png;base64,SUNPTg==";
    const customGame = game({ id: "game-1", iconImageDataUrl: savedIcon, coverImageDataUrl: processedCover });
    const router = createMemoryRouter([{
      path: "/games/:id/edit",
      element: <ConfirmationProvider><GameEditorRoute
        games={[customGame]}
        isSaving={false}
        t={t}
        onError={vi.fn()}
        onReset={vi.fn()}
        onSave={vi.fn()}
      /></ConfirmationProvider>
    }], { initialEntries: ["/games/game-1/edit"] });
    const { container } = render(<RouterProvider router={router} />);
    expect(container.querySelector(`img[src="${savedIcon}"]`)).not.toBeNull();
    expect(container.querySelector(`img[src="${processedCover}"]`)).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Remove icon" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove cover" }));

    expect(container.querySelector(`img[src="${savedIcon}"]`)).toBeNull();
    expect(container.querySelector(`img[src="${processedCover}"]`)).toBeNull();
  });

  it("renders a clean cover section and keeps card actions independent from navigation", async () => {
    const user = userEvent.setup();
    const covered = game({ id: "covered", name: "Covered", coverImageDataUrl: processedCover });
    const uncovered = game({ id: "uncovered", name: "Uncovered" });
    const onEdit = vi.fn();
    const onNewRole = vi.fn();
    const { container } = render(
      <GamesRoute
        games={[covered, uncovered]}
        t={t}
        onDelete={vi.fn()}
        onDeleteMany={vi.fn().mockResolvedValue(false)}
        onEdit={onEdit}
        onNewGame={vi.fn()}
        onNewRole={onNewRole}
      />
    );

    const coveredCard = screen.getByText("Covered").closest(".glass-panel");
    const uncoveredCard = screen.getByText("Uncovered").closest(".glass-panel");
    expect(coveredCard).toBeTruthy();
    expect(uncoveredCard).toBeTruthy();
    expect(coveredCard?.querySelector(`img[src="${processedCover}"]`)).toBeTruthy();
    const coveredImage = coveredCard?.querySelector(`img[src="${processedCover}"]`);
    expect(coveredImage?.getAttribute("loading")).toBe("lazy");
    expect(coveredImage?.getAttribute("decoding")).toBe("async");
    expect(coveredImage?.classList.contains("transition-transform")).toBe(true);
    expect(coveredCard?.querySelector("[class*='group-hover:pointer-events-auto']")).toBeTruthy();
    expect(uncoveredCard?.querySelector(".aspect-video img")).toBeNull();
    expect(container.querySelectorAll(".aspect-video")).toHaveLength(2);
    expect(screen.queryByText("Roles")).toBeNull();
    expect(screen.queryByText("Running")).toBeNull();

    await user.click(screen.getByText("Covered"));
    expect(onEdit).toHaveBeenCalledWith(covered);

    onEdit.mockClear();
    const actionsButton = within(coveredCard as HTMLElement).getByRole("button", { name: "Game actions" });
    await user.click(actionsButton);
    expect(screen.queryByRole("menuitem", { name: /compatibility/i })).toBeNull();
    await user.click(screen.getByRole("menuitem", { name: "Add role" }));
    expect(onNewRole).toHaveBeenCalledWith("covered");
    expect(onEdit).not.toHaveBeenCalled();

    actionsButton.focus();
    await user.keyboard("{Enter}{ArrowDown}");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Edit" }));
    await user.keyboard("{Enter}");
    expect(onEdit).toHaveBeenCalledWith(covered);

    onNewRole.mockClear();
    expect(fireEvent.contextMenu(coveredCard as HTMLElement, { clientX: 240, clientY: 160 })).toBe(false);
    await user.click(screen.getByRole("menuitem", { name: "Add role" }));
    expect(onNewRole).toHaveBeenCalledWith("covered");
  });

  it("uploads and removes a custom game cover in the editor", async () => {
    const user = userEvent.setup();
    const customGame = game({
      id: "game-1",
      name: "Custom game",
      iconImageDataUrl: "data:image/png;base64,SUNPTg=="
    });
    const router = createMemoryRouter([{
      path: "/games/:id/edit",
      element: <ConfirmationProvider><GameEditorRoute
        games={[customGame]}
        isSaving={false}
        t={t}
        onError={vi.fn()}
        onReset={vi.fn()}
        onSave={vi.fn()}
      /></ConfirmationProvider>
    }], { initialEntries: ["/games/game-1/edit"] });
    const { container } = render(<RouterProvider router={router} />);
    const file = new File(["cover"], "cover.png", { type: "image/png" });

    await user.upload(screen.getByLabelText("Choose cover"), file);
    expect(container.querySelector(`img[src="${processedCover}"]`)).toBeTruthy();

    const removeCoverButton = screen.getByRole("button", { name: "Remove cover" });
    const removeIconButton = screen.getByRole("button", { name: "Remove icon" });
    expect(removeCoverButton.className).toContain("size-[var(--control-min-size)]");
    expect(removeIconButton.className).toContain("size-[var(--control-min-size)]");

    await user.click(removeCoverButton);
    expect(container.querySelector(`img[src="${processedCover}"]`)).toBeNull();
  });

  it("keeps a name typed while a chosen cover is still processing", async () => {
    const user = userEvent.setup();
    let finishCover!: (value: string) => void;
    vi.mocked(createGameCoverImageDataUrl).mockImplementationOnce(
      () => new Promise((resolve) => { finishCover = resolve; })
    );
    const router = createMemoryRouter([{
      path: "/games/:id/edit",
      element: <ConfirmationProvider><GameEditorRoute
        games={[game({ id: "game-1", name: "Custom game" })]}
        isSaving={false}
        t={t}
        onError={vi.fn()}
        onReset={vi.fn()}
        onSave={vi.fn()}
      /></ConfirmationProvider>
    }], { initialEntries: ["/games/game-1/edit"] });
    const { container } = render(<RouterProvider router={router} />);

    await user.upload(screen.getByLabelText("Choose cover"), new File(["cover"], "cover.png", { type: "image/png" }));
    const name = document.getElementById("game-name") as HTMLInputElement;
    await user.clear(name);
    await user.type(name, "Renamed while processing");
    finishCover(processedCover);

    await waitFor(() => expect(container.querySelector(`img[src="${processedCover}"]`)).toBeTruthy());
    expect(name.value).toBe("Renamed while processing");
  });

  it("ignores a cover that finishes processing after a newer pick or a removal", async () => {
    const user = userEvent.setup();
    const finishers: Array<(value: string) => void> = [];
    vi.mocked(createGameCoverImageDataUrl)
      .mockImplementationOnce(() => new Promise((resolve) => { finishers.push(resolve); }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishers.push(resolve); }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishers.push(resolve); }));
    const { container } = renderGameEditor();
    const pick = (name: string) => user.upload(
      screen.getByLabelText("Choose cover"),
      new File([name], name, { type: "image/png" })
    );
    const save = screen.getByRole("button", { name: en["games.form.save"] }) as HTMLButtonElement;

    await pick("slow.png");
    await pick("fast.png");
    expect(save.disabled).toBe(true);
    await act(async () => finishers[1]("data:image/webp;base64,RkFTVA=="));
    await act(async () => finishers[0]("data:image/webp;base64,U0xPVw=="));
    expect(container.querySelector('img[src="data:image/webp;base64,RkFTVA=="]')).toBeTruthy();
    expect(container.querySelector('img[src="data:image/webp;base64,U0xPVw=="]')).toBeNull();
    expect(save.disabled).toBe(false);

    await pick("late.png");
    await user.click(screen.getByRole("button", { name: "Remove cover" }));
    await act(async () => finishers[2]("data:image/webp;base64,TEFURQ=="));
    expect(container.querySelector("img")).toBeNull();
    expect(save.disabled).toBe(false);
  });

  it("locks the image controls while the game is being saved", () => {
    renderGameEditor({ coverImageDataUrl: processedCover, iconImageDataUrl: processedCover }, true);

    for (const name of ["Choose image", "Remove icon", "Choose cover", "Remove cover"]) {
      expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled, name).toBe(true);
    }
  });

  it("shows the packaged cover without editing controls for a built-in game", () => {
    const builtinGame = game({
      id: "builtin-flyff-universe",
      source: "builtin",
      builtinKey: "flyff-universe",
      name: "Flyff Universe"
    });
    const router = createMemoryRouter([{
      path: "/games/:id/edit",
      element: <ConfirmationProvider><GameEditorRoute
        games={[builtinGame]}
        isSaving={false}
        t={t}
        onError={vi.fn()}
        onReset={vi.fn()}
        onSave={vi.fn()}
      /></ConfirmationProvider>
    }], { initialEntries: ["/games/builtin-flyff-universe/edit"] });
    const { container } = render(<RouterProvider router={router} />);

    const name = screen.getByRole("textbox", { name: "Game name" }) as HTMLInputElement;

    expect(screen.getByText("The packaged cover is used for this built-in game.")).toBeTruthy();
    expect(name.value).toBe("Flyff Universe");
    expect(name.disabled).toBe(true);
    expect(name.maxLength).toBe(80);
    expect(screen.queryByLabelText("Choose cover")).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove cover" })).toBeNull();
    expect(container.querySelector('img[src*="flyff-universe-cover"]')).toBeTruthy();
  });

});

const t: Translator = (key) => en[key];

function renderGameEditor(overrides: Partial<Game> = {}, isSaving = false) {
  const router = createMemoryRouter([{
    path: "/games/:id/edit",
    element: <ConfirmationProvider><GameEditorRoute
      games={[game({ id: "game-1", ...overrides })]}
      isSaving={isSaving}
      t={t}
      onError={vi.fn()}
      onReset={vi.fn()}
      onSave={vi.fn()}
    /></ConfirmationProvider>
  }], { initialEntries: ["/games/game-1/edit"] });
  return render(<RouterProvider router={router} />);
}

function game(overrides: Partial<Game> = {}): Game {
  return {
    id: "game",
    source: "custom",
    name: "Game",
    defaultLaunchUrl: "https://example.test/play",
    createdAt: "2026-07-15T00:00:00.000Z",
    updatedAt: "2026-07-15T00:00:00.000Z",
    ...overrides
  };
}
