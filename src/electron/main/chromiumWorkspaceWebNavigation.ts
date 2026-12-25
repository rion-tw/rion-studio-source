import { RionBridgeError } from "../ipc/errors";
import type { ChromiumRoleSurfaceWebContentsPort } from "./chromiumRoleSurfacePorts";

export type WorkspaceWebFailureSource = "did-fail-load" | "did-fail-provisional-load" |
  "load-url" | "network" | "render-process-gone";

interface Navigation {
  readonly resolve: () => void;
  readonly reject: (error: RionBridgeError) => void;
  url: string | undefined;
  started: boolean;
}

const error = (code: string) => new RionBridgeError({
  code: `ELECTRON_GLOBAL_WEB_NAVIGATION_${code}`,
  message: "The Workspace Web navigation did not complete."
});

/** EventBound, one current main-frame operation per exact WebContents. Loading
 * is presentation state; a document/in-page commit completes navigation. A new
 * intent supersedes the old observer synchronously, before calling Chromium.
 */
export class ChromiumWorkspaceWebNavigation {
  #pending: Navigation | null = null;
  #url: string | undefined;
  #failed = false;
  #uncommitted = false;
  /** The address whose request failed while Chromium still has to commit its
   * error page. Until then the previous document is current, so a history or
   * reload request would act on it and take over this failure's events. */
  #errorPageUrl: string | null = null;
  #deferredBegin: (() => void) | null = null;
  loading = false;
  errorCode: number | undefined;

  constructor(
    readonly contents: ChromiumRoleSurfaceWebContentsPort,
    readonly changed: () => void,
    readonly failed: (code: number, url: string, source: WorkspaceWebFailureSource, networkError?: string) => void
  ) {}

  get url(): string | undefined { return this.#url; }

  run(begin: () => void | Promise<void>, url?: string): Promise<void> {
    this.cancel("SUPERSEDED");
    // Intent is held on #pending; the displayed URL follows Chromium events.
    if (this.#errorPageUrl === null) this.#url = undefined;
    this.#failed = false;
    this.loading = true;
    this.errorCode = undefined;
    const completion = new Promise<void>((resolve, reject) => {
      this.#pending = { resolve, reject, url, started: false };
    });
    const pending = this.#pending!;
    this.changed();
    // EventBound: the failed navigation's own terminal event submits this once.
    if (this.#errorPageUrl === null) this.#submit(pending, begin);
    else this.#deferredBegin = () => this.#submit(pending, begin);
    return completion;
  }

  #submit(pending: Navigation, begin: () => void | Promise<void>): void {
    if (this.#pending !== pending) return;
    this.#url = undefined;
    try {
      const promise = begin();
      void promise?.catch((cause: unknown) => {
        if (this.#pending !== pending) return;
        const nativeCode = (cause as { errorCode?: unknown } | null)?.errorCode;
        this.fail(Number.isSafeInteger(nativeCode) ? nativeCode as number : 0,
          pending.url ?? this.contents.getURL(), "load-url");
      });
    } catch {
      if (this.#pending === pending) this.fail(0, pending.url ?? this.contents.getURL(), "load-url");
    }
  }

  /** Chromium ended the failed navigation; its error page is now current. */
  #errorPageSettled(): boolean {
    const begin = this.#deferredBegin;
    this.#errorPageUrl = null;
    this.#deferredBegin = null;
    begin?.();
    return begin !== null;
  }

  started(url?: string): void {
    // A navigation the page starts meanwhile cannot capture a deferred intent,
    // which supersedes it as soon as the error page is current.
    if (this.#deferredBegin) return;
    // A delayed start from the superseded request cannot capture an intent that
    // has not yet received its own start event. Redirects have their own event.
    if (this.#pending && !this.#pending.started && this.#pending.url !== undefined &&
        url !== undefined && this.#pending.url !== url) return;
    if (this.#pending?.started) this.cancel("SUPERSEDED");
    if (this.#pending) {
      this.#pending.started = true;
      this.#pending.url = url ?? this.#pending.url;
    }
    this.#url = url ?? this.#pending?.url;
    this.#uncommitted = true;
    this.#failed = false;
    this.loading = true;
    this.errorCode = undefined;
    this.changed();
  }

  redirected(url: string): void {
    this.#url = url;
    if (this.#pending) this.#pending.url = url;
  }

  committed(url: string): boolean {
    if (this.#failed || (this.#pending && !this.#pending.started) || url !== this.contents.getURL() ||
        (this.#pending?.url !== undefined && this.#pending.url !== url)) return false;
    this.#url = url;
    this.#uncommitted = false;
    const pending = this.#pending;
    this.#pending = null;
    pending?.resolve();
    return true;
  }

  finished(): void {
    // The error page of the failure this navigation replaced can still finish.
    if (this.#pending?.started) return;
    if (!this.#failed && this.#url !== undefined && this.#url !== this.contents.getURL()) return;
    this.loading = false;
    this.changed();
  }

  /** EventBound: a start that never commits (204, download, refused redirect)
   * reports neither a commit nor a failure; the page stays on its document. */
  stopped(): void {
    if (this.#errorPageUrl !== null && this.#errorPageSettled()) return;
    // A stop before this intent's start still belongs to the previous document.
    if (!this.loading || (this.#pending && !this.#pending.started)) return;
    this.#abandon();
  }

  fail(code: number, url: string, source: WorkspaceWebFailureSource, networkError?: string): void {
    if (source === "render-process-gone") {
      url = this.#pending?.url ?? this.#url ?? url;
      this.#errorPageUrl = null;
    } else if (this.#errorPageUrl === url && source.startsWith("did-fail-")) {
      // This failure was already reported from its network request.
      if (source === "did-fail-load") this.#errorPageSettled();
      return;
    }
    // Before this intent's start, native events still belong to the previous
    // document. loadURL rejection is separately fenced by its captured promise.
    if (this.#pending && !this.#pending.started && source !== "load-url" &&
        source !== "render-process-gone") return;
    if (url !== (this.#pending?.url ?? this.#url ?? this.contents.getURL())) return;
    if (this.#failed) return;
    if (code === -3) {
      // Starting a navigation aborts a page that is still loading; that
      // did-fail-load names the page being left, even on a reload of its URL.
      if (source === "did-fail-load" && this.#uncommitted) return;
      this.#abandon();
      return;
    }
    if (source === "network" && this.#uncommitted) this.#errorPageUrl = url;
    this.loading = false;
    this.#failed = true;
    this.#url = url;
    this.errorCode = code;
    this.cancel("FAILED");
    this.failed(code, url, source, networkError);
    this.changed();
  }

  cancel(reason: "SUPERSEDED" | "CANCELLED" | "FAILED" | "DESTROYED"): void {
    const pending = this.#pending;
    this.#pending = null;
    this.#deferredBegin = null;
    pending?.reject(error(reason));
  }

  /** The displayed URL returns to the document Chromium still shows. */
  #abandon(): void {
    this.loading = false;
    this.#url = undefined;
    this.#uncommitted = false;
    this.cancel("CANCELLED");
    this.changed();
  }
}
