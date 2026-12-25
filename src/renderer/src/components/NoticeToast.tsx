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
}

export function NoticeToast({ notice, t, onError, onNotify }: NoticeToastProps): JSX.Element {
  const [isUndoing, setIsUndoing] = useState(false);

  async function undo(): Promise<void> {
    setIsUndoing(true);
    try {
      const result = await window.rionStudio.undoDeletion();
      onNotify(t("undo.restored").replace("{count}", String(result.restoredCount)));
    } catch (error) {
      // Core keeps the deletion after any other failure, so a retry can still succeed.
      if (getErrorCode(error) === "DELETION_UNDO_UNAVAILABLE") onNotify(null);
      onError(error);
    } finally {
      setIsUndoing(false);
    }
  }

  return (
    <AppToast
      message={notice.message}
      tone="notice"
      action={notice.canUndo ? (
        <Button
          type="button"
          className="pointer-events-auto -my-1 shrink-0"
          size="sm"
          variant="outline"
          disabled={isUndoing}
          onClick={() => void undo()}
        >
          <Undo2 size={14} />
          {t("undo.action")}
        </Button>
      ) : null}
    />
  );
}
