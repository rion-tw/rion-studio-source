export const WORKSPACE_WEB_FIND_CHANNEL = "rion:workspace-web-chrome:find";
export const MAX_WORKSPACE_WEB_FIND_TEXT = 256;

/** What a shell asks its page: search, or end the search. */
export interface WorkspaceWebFindRequest {
  /** Empty text clears the matches and keeps the find row open. */
  readonly text: string;
  readonly forward: boolean;
  /** Starts over at the first match instead of moving from the current one. */
  readonly restart: boolean;
}

export type WorkspaceWebFindUpdate =
  | Readonly<{ surfaceId: string; generation: number; type: "open" }>
  | Readonly<{
      surfaceId: string;
      generation: number;
      type: "result";
      activeMatch: number;
      matches: number;
    }>;

export function parseWorkspaceWebFindRequest(value: unknown): WorkspaceWebFindRequest | null {
  if (!exactRecord(value, ["text", "forward", "restart"])) return null;
  return typeof value.text === "string" &&
    value.text.length <= MAX_WORKSPACE_WEB_FIND_TEXT &&
    typeof value.forward === "boolean" && typeof value.restart === "boolean"
    ? { text: value.text, forward: value.forward, restart: value.restart }
    : null;
}

export function parseWorkspaceWebFindUpdate(value: unknown): WorkspaceWebFindUpdate | null {
  const identity = ["surfaceId", "generation", "type"];
  const isOpen = exactRecord(value, identity) && value.type === "open";
  const isResult = !isOpen && exactRecord(value, [...identity, "activeMatch", "matches"]) &&
    value.type === "result" && isCount(value.activeMatch) && isCount(value.matches);
  return (isOpen || isResult) && typeof value.surfaceId === "string" && isCount(value.generation)
    ? value as unknown as WorkspaceWebFindUpdate
    : null;
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function exactRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every((key) => key in value);
}

export interface WorkspaceWebFindElements {
  readonly addressForm: HTMLElement;
  readonly close: HTMLButtonElement;
  readonly form: HTMLFormElement;
  readonly input: HTMLInputElement;
  readonly next: HTMLButtonElement;
  readonly open: HTMLButtonElement;
  readonly previous: HTMLButtonElement;
  readonly status: HTMLElement;
}

export interface WorkspaceWebFindControls {
  navigated: () => void;
  update: (update: WorkspaceWebFindUpdate) => void;
}

/** The find row replaces the address row while it is open. */
export function installWorkspaceWebFind(
  elements: WorkspaceWebFindElements,
  send: (request: WorkspaceWebFindRequest | null) => void
): WorkspaceWebFindControls {
  const { addressForm, form, input, status } = elements;
  let searched = "";
  const showStatus = (text: string, hasMatches: boolean) => {
    status.textContent = text;
    status.dataset.none = String(!hasMatches);
    elements.next.disabled = !hasMatches;
    elements.previous.disabled = !hasMatches;
  };
  const search = (forward: boolean) => {
    const text = input.value.slice(0, MAX_WORKSPACE_WEB_FIND_TEXT);
    if (!text) showStatus("", false);
    send({ text, forward, restart: text !== searched });
    searched = text;
  };
  const open = () => {
    addressForm.hidden = true;
    form.hidden = false;
    elements.open.setAttribute("aria-expanded", "true");
    input.focus();
    input.select();
  };
  const close = () => {
    if (form.hidden) return;
    form.hidden = true;
    addressForm.hidden = false;
    elements.open.setAttribute("aria-expanded", "false");
    searched = "";
    showStatus("", false);
    send(null);
  };
  showStatus("", false);
  elements.open.addEventListener("click", () => { if (form.hidden) open(); else close(); });
  elements.close.addEventListener("click", close);
  elements.next.addEventListener("click", () => search(true));
  elements.previous.addEventListener("click", () => search(false));
  input.addEventListener("input", (event) => {
    if (!(event as InputEvent).isComposing) search(true);
  });
  input.addEventListener("compositionend", () => search(true));
  input.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") search(!event.shiftKey);
    else if (event.key === "Escape") close();
    else return;
    event.preventDefault();
  });
  form.addEventListener("submit", (event) => event.preventDefault());
  return {
    // A new document has no search yet, so the next search starts over.
    navigated: () => {
      searched = "";
      showStatus("", false);
    },
    update: (update) => {
      if (update.type === "open") {
        open();
      } else if (!form.hidden && searched) {
        showStatus(
          update.matches > 0 ? `${update.activeMatch}/${update.matches}` : status.dataset.empty ?? "",
          update.matches > 0
        );
      }
    }
  };
}
