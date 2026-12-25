import {
  WORKSPACE_WEB_FIND_CHANNEL,
  type WorkspaceWebFindRequest,
  type WorkspaceWebFindUpdate
} from "../../shared/workspaceWebFind";
import type {
  ChromiumRoleSurfaceEventMap,
  ChromiumRoleSurfaceInputEvent,
  ChromiumRoleSurfaceWebContentsPort
} from "./chromiumRoleSurfacePorts";

/** Cmd+F on macOS and Ctrl+F on Windows, by key position under any input method. */
export function isWorkspaceWebFindShortcut(
  platform: "darwin" | "win32",
  input: ChromiumRoleSurfaceInputEvent
): boolean {
  const [primary, other] = platform === "darwin"
    ? [input.meta, input.control]
    : [input.control, input.meta];
  return input.type === "keyDown" && primary && !other && !input.alt && !input.shift &&
    (input.code === "KeyF" || input.key.toLowerCase() === "f");
}

interface ChromiumWorkspaceWebFindInput {
  readonly canOpen: () => boolean;
  readonly generation: number;
  readonly page: ChromiumRoleSurfaceWebContentsPort;
  readonly platform: "darwin" | "win32";
  readonly shell: ChromiumRoleSurfaceWebContentsPort;
  readonly surfaceId: string;
}

/** Find in page for one Workspace Web pair: its page and its local shell. */
export class ChromiumWorkspaceWebFind {
  readonly #input: ChromiumWorkspaceWebFindInput;
  #requestId: number | null = null;

  constructor(input: ChromiumWorkspaceWebFindInput) {
    this.#input = input;
    for (const contents of [input.page, input.shell]) contents.on("before-input-event", this.#onInput);
    input.page.on("found-in-page", this.#onFound);
  }

  /** `null` ends the search and returns the keyboard to the page. */
  apply(request: WorkspaceWebFindRequest | null): void {
    const { page } = this.#input;
    if (page.isDestroyed()) return;
    if (request?.text) {
      this.#requestId = page.findInPage?.(request.text, {
        forward: request.forward,
        findNext: request.restart
      }) ?? null;
      return;
    }
    this.#requestId = null;
    page.stopFindInPage?.("keepSelection");
  }

  focusPage(): void {
    if (!this.#input.page.isDestroyed()) this.#input.page.focus?.();
  }

  dispose(): void {
    for (const contents of [this.#input.page, this.#input.shell]) {
      contents.removeListener("before-input-event", this.#onInput);
    }
    this.#input.page.removeListener("found-in-page", this.#onFound);
  }

  readonly #onInput: ChromiumRoleSurfaceEventMap["before-input-event"] = (event, input) => {
    if (!isWorkspaceWebFindShortcut(this.#input.platform, input) || !this.#input.canOpen()) return;
    event.preventDefault();
    if (input.isAutoRepeat) return;
    this.#input.shell.focus?.();
    this.#send({ ...this.#identity(), type: "open" });
  };

  readonly #onFound: ChromiumRoleSurfaceEventMap["found-in-page"] = (_event, result) => {
    // A superseded search can still report; only the latest request counts.
    if (result.requestId !== this.#requestId) return;
    this.#send({
      ...this.#identity(),
      type: "result",
      activeMatch: result.activeMatchOrdinal,
      matches: result.matches
    });
  };

  #identity() {
    return { surfaceId: this.#input.surfaceId, generation: this.#input.generation };
  }

  #send(update: WorkspaceWebFindUpdate): void {
    if (!this.#input.shell.isDestroyed()) this.#input.shell.send(WORKSPACE_WEB_FIND_CHANNEL, update);
  }
}
