import { join } from "node:path";

import { nativeDialogTitle } from "./workspaceWebStatus";

/** The part of Electron's `DownloadItem` this policy uses. */
export interface WorkspaceWebDownloadItem {
  getFilename: () => string;
  getSavePath: () => string;
  hasUserGesture: () => boolean;
  once: (
    event: "done",
    listener: (event: unknown, state: "completed" | "cancelled" | "interrupted") => void
  ) => unknown;
  setSaveDialogOptions: (options: { defaultPath: string; title: string }) => void;
}

export interface WorkspaceWebDownloadResult {
  readonly fileName: string;
  readonly path: string;
  readonly state: "completed" | "failed";
}

interface WorkspaceWebDownloadOwner {
  readonly directory: () => string;
  readonly finished: (result: WorkspaceWebDownloadResult) => void;
}

let owner: WorkspaceWebDownloadOwner | null = null;

/** Workspace Web downloads stay blocked until the desktop shell can report them. */
export function enableWorkspaceWebDownloads(next: WorkspaceWebDownloadOwner): () => void {
  owner = next;
  return () => { if (owner === next) owner = null; };
}

/**
 * Accepts only a download the person just asked for. Chromium then shows the
 * operating system's save dialog, so a page never chooses where a file goes.
 */
export function acceptWorkspaceWebDownload(item: WorkspaceWebDownloadItem): boolean {
  if (!owner || !item.hasUserGesture()) return false;
  const fileName = item.getFilename();
  item.setSaveDialogOptions({
    defaultPath: join(owner.directory(), fileName),
    title: nativeDialogTitle("webDownload")
  });
  item.once("done", (_event, state) => {
    // Cancelling in the save dialog is the person's own choice, not a result.
    if (state === "cancelled") return;
    owner?.finished(Object.freeze({
      fileName,
      path: item.getSavePath(),
      state: state === "completed" ? "completed" : "failed"
    }));
  });
  return true;
}
