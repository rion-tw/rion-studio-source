// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NoticeToast } from "../src/renderer/src/components/NoticeToast";
import type { Language, Translator } from "../src/renderer/src/i18n";
import { toMessage } from "../src/renderer/src/app/errorUtils";
import en from "../src/renderer/src/i18n/en.json";
import ja from "../src/renderer/src/i18n/ja.json";
import zhCN from "../src/renderer/src/i18n/zh-CN.json";
import zhTW from "../src/renderer/src/i18n/zh-TW.json";

const t: Translator = (key) => en[key] ?? key;
afterEach(cleanup);

function renderToast(canUndo: boolean, undoDeletion = vi.fn(), canUndoEarlier = false) {
  Object.assign(window, { rionStudio: { undoDeletion } });
  const onNotify = vi.fn();
  const onError = vi.fn();
  const onUndoWaits = vi.fn();
  render(<NoticeToast notice={{ message: "Deleted 1; skipped 0.", canUndo, canUndoEarlier }} t={t}
    onError={onError} onNotify={onNotify} onUndoWaits={onUndoWaits} />);
  return { onError, onNotify, onUndoWaits, undoDeletion };
}

async function clickUndo(name = "Undo") {
  await act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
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
    const failure = Object.assign(new Error("Too many windows."), { code: "DELETION_UNDO_WINDOW_LIMIT" });
    const undoDeletion = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce({ restoredCount: 1 });
    const { onError, onNotify, onUndoWaits } = renderToast(true, undoDeletion);
    await clickUndo();
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
    expect(onNotify).not.toHaveBeenCalled();
    await clickUndo();
    expect(onNotify).toHaveBeenCalledExactlyOnceWith("Restored 1.");
    expect(onUndoWaits.mock.calls).toEqual([[true], [false]]);
  });

  it("restores an earlier deletion that waited for room beside the newer one", async () => {
    const { onNotify, onUndoWaits, undoDeletion } =
      renderToast(true, vi.fn(async () => ({ restoredCount: 1 })), true);
    await clickUndo();
    expect(undoDeletion).toHaveBeenLastCalledWith(false);
    // The newer deletion came back; the earlier one still waits.
    expect(onUndoWaits).not.toHaveBeenCalled();
    await clickUndo("Restore earlier deletion");
    expect(undoDeletion).toHaveBeenLastCalledWith(true);
    expect(onUndoWaits).toHaveBeenCalledExactlyOnceWith(false);
    expect(onNotify).toHaveBeenLastCalledWith("Restored 1.");
  });

  it("explains in every language how to make room", () => {
    const failure = { code: "DELETION_UNDO_WINDOW_LIMIT", message: "raw Core text" };
    for (const [language, dictionary] of Object.entries({ en, ja, "zh-CN": zhCN, "zh-TW": zhTW })) {
      const message = toMessage(failure, language as Language, (key) => dictionary[key]);
      expect(message).toContain("32");
      expect(message).toContain(dictionary["undo.earlier"]);
    }
  });
});
