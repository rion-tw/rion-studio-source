// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NoticeToast } from "../src/renderer/src/components/NoticeToast";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";

const t: Translator = (key) => en[key] ?? key;
afterEach(cleanup);

function renderToast(canUndo: boolean, undoDeletion = vi.fn()) {
  Object.assign(window, { rionStudio: { undoDeletion } });
  const onNotify = vi.fn();
  const onError = vi.fn();
  render(<NoticeToast notice={{ message: "Deleted 1; skipped 0.", canUndo }} t={t}
    onError={onError} onNotify={onNotify} />);
  return { onError, onNotify, undoDeletion };
}

async function clickUndo() {
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Undo" })); });
}

describe("notice toast", () => {
  it("offers undo only for a deletion", () => {
    renderToast(false);
    expect(screen.getByRole("status").textContent).toBe("Deleted 1; skipped 0.");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says how much came back", async () => {
    const { onNotify } = renderToast(true, vi.fn(async () => ({ restoredCount: 2 })));
    await clickUndo();
    expect(onNotify).toHaveBeenCalledExactlyOnceWith("Restored 2.");
  });

  it("replaces the offer with the reason when undo fails", async () => {
    const failure = Object.assign(new Error("There is no deletion left to undo."), {
      code: "DELETION_UNDO_UNAVAILABLE"
    });
    const { onError, onNotify } = renderToast(true, vi.fn().mockRejectedValue(failure));
    await clickUndo();
    expect(onNotify).toHaveBeenCalledExactlyOnceWith(null);
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
  });

  it("keeps the offer after a conflict, so the undo can be tried again", async () => {
    const failure = Object.assign(new Error("Too many windows."), { code: "GAME_WINDOW_LIMIT_REACHED" });
    const undoDeletion = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce({ restoredCount: 1 });
    const { onError, onNotify } = renderToast(true, undoDeletion);
    await clickUndo();
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
    expect(onNotify).not.toHaveBeenCalled();
    await clickUndo();
    expect(onNotify).toHaveBeenCalledExactlyOnceWith("Restored 1.");
  });
});
