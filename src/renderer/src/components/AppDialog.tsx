import { type JSX, type ReactNode, useId, useLayoutEffect, useRef } from "react";

import { cn } from "../lib/utils";
import { Surface } from "./ui/patterns";

interface AppDialogProps {
  children: ReactNode;
  className?: string;
  description?: ReactNode;
  footer?: ReactNode;
  isOpen: boolean;
  onClose: () => void;
  title: ReactNode;
}

/** Modal shell shared by the app's small task dialogs. */
export function AppDialog({
  children,
  className,
  description,
  footer,
  isOpen,
  onClose,
  title
}: AppDialogProps): JSX.Element {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const id = useId();

  // A layout effect, because the opener must regain focus before an unmounted
  // dialog leaves the DOM.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !isOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (opener?.isConnected) opener.focus();
    };
  }, [isOpen]);

  return (
    <dialog
      ref={dialogRef}
      aria-describedby={description ? `${id}-description` : undefined}
      aria-labelledby={`${id}-title`}
      className={cn(
        "app-dialog m-auto w-[min(640px,calc(100vw-2rem))] max-w-none border-0 bg-transparent p-0 text-foreground",
        className
      )}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={(event) => {
        // StrictMode closes and reopens the dialog before its close event arrives.
        if (!event.currentTarget.open) onClose();
      }}
    >
      {isOpen ? (
        <Surface className="grid max-h-[calc(100vh-2rem)] gap-4 overflow-auto p-5" radius="lg" variant="modal">
          <div className="grid gap-1.5">
            <h2 id={`${id}-title`} className="text-title font-semibold">{title}</h2>
            {description ? (
              <p id={`${id}-description`} className="text-control font-medium text-muted-foreground">
                {description}
              </p>
            ) : null}
          </div>
          {children}
          {footer ? <div className="flex flex-wrap justify-end gap-2">{footer}</div> : null}
        </Surface>
      ) : null}
    </dialog>
  );
}
