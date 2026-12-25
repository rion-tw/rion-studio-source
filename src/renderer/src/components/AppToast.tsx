import { AlertCircle } from "lucide-react";
import { type JSX, type ReactNode, useLayoutEffect, useRef } from "react";

import { cn } from "../lib/utils";
import { Surface } from "./ui/patterns";

interface AppToastProps {
  /** A control the toast offers; the toast itself never takes the pointer. */
  action?: ReactNode;
  message: string;
  tone: "error" | "notice";
}

export function AppToast({ action, message, tone }: AppToastProps): JSX.Element {
  const toastRef = useRef<HTMLDivElement>(null);
  const isError = tone === "error";

  // An open modal blurs the page, and an ordinary toast with it. Joining the
  // top layer keeps the message readable while the dialog waits for a retry.
  useLayoutEffect(() => {
    const toast = toastRef.current;
    if (!toast || !document.querySelector("dialog[open]")) return;
    toast.popover = "manual";
    toast.showPopover();
    return () => {
      toast.hidePopover();
      toast.popover = null;
    };
  }, [message]);

  return (
    <Surface
      ref={toastRef}
      className={cn(
        "pointer-events-none absolute bottom-5 left-1/2 right-auto top-auto z-[var(--layer-toast)] flex w-fit max-w-[min(720px,calc(100%_-_2.5rem))] -translate-x-1/2 items-start gap-3 px-4 py-3 text-body md:bottom-6 md:max-w-[min(720px,calc(100%_-_3rem))]",
        isError ? "border-destructive/30 text-destructive" : "border-activity/30 text-foreground"
      )}
      role={isError ? "alert" : "status"}
      variant="strong"
    >
      <AlertCircle className={cn("mt-0.5 shrink-0", !isError && "text-activity")} size={17} />
      <span className="min-w-0 break-words">{message}</span>
      {action}
    </Surface>
  );
}
