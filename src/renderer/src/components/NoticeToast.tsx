import { Undo2 } from "lucide-react";
import { type JSX, useState } from "react";

import { getErrorCode } from "../app/errorUtils";
import type { AppNotice, NotifyUser } from "../app/notice";
import type { Translator } from "../i18n";
import { AppToast } from "./AppToast";
import { Button } from "./ui/button";

interface NoticeToastProps {
  notice: AppNotice;
  t: Translator;
  onError: (error: unknown) => void;
  onNotify: NotifyUser;
  /** Reports whether Core still keeps a deletion that waits for room. */
  onUndoWaits: (waits: boolean) => void;
}

export function NoticeToast({ notice, t, onError, onNotify, onUndoWaits }: NoticeToastProps): JSX.Element {
  const [isUndoing, setIsUndoing] = useState(false);

  async function undo(earlier: boolean): Promise<void> {
    setIsUndoing(true);
    try {
      const result = await window.rionStudio.undoDeletion(earlier);
      if (earlier || !notice.canUndoEarlier) onUndoWaits(false);
      onNotify(t("undo.restored").replace("{count}", String(result.restoredCount)));
    } catch (error) {
      // Core keeps the deletion after any other failure, so a retry can still succeed.
      const code = getErrorCode(error);
      if (code === "DELETION_UNDO_WINDOW_LIMIT") onUndoWaits(true);
      if (code === "DELETION_UNDO_UNAVAILABLE") {
        if (earlier) onUndoWaits(false);
        onNotify(null);
      }
      onError(error);
    } finally {
      setIsUndoing(false);
    }
  }

  const undoButton = (earlier: boolean): JSX.Element => (
    <Button
      type="button"
      className="pointer-events-auto -my-1 shrink-0"
      size="sm"
      variant="outline"
      disabled={isUndoing}
      onClick={() => void undo(earlier)}
    >
      <Undo2 size={14} />
      {t(earlier ? "undo.earlier" : "undo.action")}
    </Button>
  );

  return (
    <AppToast
      message={notice.message}
      tone="notice"
      action={notice.canUndo ? (
        <>
          {undoButton(false)}
          {notice.canUndoEarlier && undoButton(true)}
        </>
      ) : null}
    />
  );
}
