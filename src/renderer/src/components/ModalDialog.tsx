import { type JSX, type ReactNode, useId, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "../lib/utils";
import { ModalContainerContext } from "./modalContainer";
import { Surface } from "./ui/patterns";

interface ModalDialogProps {
  actions: ReactNode;
  children: ReactNode;
  description: string;
  title: string;
  wide?: boolean;
  /** Escape closes through this; leave it out while the dialog has to stay open. */
  onClose?: () => void;
}

export function ModalDialog({ actions, children, description, title, wide = false, onClose }: ModalDialogProps): JSX.Element {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  // A native modal makes the page behind it inert and keeps focus inside; the
  // opener regains focus before the dialog leaves the DOM.
  useLayoutEffect(() => {
    if (!dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (opener?.isConnected) opener.focus();
    };
  }, [dialog]);

  return createPortal(
    <dialog
      ref={setDialog}
      aria-describedby={descriptionId}
      aria-labelledby={titleId}
      className={cn(
        "app-dialog m-auto max-w-none border-0 bg-transparent p-0 text-foreground",
        wide ? "w-[min(680px,calc(100vw-2.5rem))]" : "w-[min(560px,calc(100vw-2.5rem))]"
      )}
      closedby={onClose ? "closerequest" : "none"}
      // Desktop E2E finds these dialogs by the role attribute.
      role="dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose?.();
      }}
    >
      <ModalContainerContext value={dialog}>
        <Surface className="flex max-h-[calc(100vh-2.5rem)] w-full flex-col overflow-hidden" radius="lg" variant="modal">
          <div className="glass-divider border-b px-5 py-4">
            <h2 id={titleId} className="text-heading font-semibold text-foreground">{title}</h2>
            <p id={descriptionId} className="mt-1 text-control text-muted-foreground">{description}</p>
          </div>
          {/* Chromium focuses a scrollable body first, which is the keyboard scroll target. */}
          <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto px-5 py-4 focus-visible:outline-none">{children}</div>
          <div className="glass-divider flex shrink-0 justify-end gap-2 border-t px-5 py-4">{actions}</div>
        </Surface>
      </ModalContainerContext>
    </dialog>,
    document.body
  );
}
