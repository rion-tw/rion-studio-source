import { isWorkspaceStartUrl } from "./workspaceStartPage";
import { canonicalWorkspaceWebUrl } from "./workspaceWebChrome";

/** Presentation only: never use the shortened value as authoritative state. */
export function displayWorkspaceWebUrl(url: string): string {
  if (isWorkspaceStartUrl(url)) return "";
  return url.replace(/^https:\/\/(?:www\.)?/u, "");
}

export function resolveWorkspaceWebAddress(value: string): string | null {
  const input = value.trim();
  if (!input) return null;
  if (/^https?:/iu.test(input)) {
    return /^https?:\/\//iu.test(input) ? canonicalWorkspaceWebUrl(input) : null;
  }
  // A port on a host is not a URI scheme, and neither is the colon of a phrase
  // (`error: not found`, `site:example.com cats`). Explicit other schemes stay invalid.
  const host = input.split(/[/?#]/u, 1)[0]!;
  const hostWithPort = /^(?:localhost|[^\s:]+\.[^\s:]+|\[[^\]]+\]):\d+$/iu.test(host);
  const isPhrase = /\s/u.test(input) && !/^[^\s:]+:\/\//u.test(input);
  if (/^[a-z][a-z\d+.-]*:/iu.test(input) && !hostWithPort && !isPhrase) return null;
  if (!/\s/u.test(input) && !isNumericShorthandHost(host) && (
    /^(?:localhost)(?::\d+)?$/iu.test(host) ||
    /^\[[^\]]+\](?::\d+)?$/u.test(host) ||
    /^[^\s:@]+\.[^\s:@]+(?::\d+)?$/u.test(host)
  )) {
    // A dotted word the URL parser rejects (`v1.2`) is a query, not an error.
    const destination = canonicalWorkspaceWebUrl(input);
    if (destination) return destination;
  }
  return canonicalWorkspaceWebUrl(`https://www.google.com/search?q=${encodeURIComponent(input)}`);
}

/**
 * Dotted numbers other than a full IPv4 address (`3.14`, `1.5`) are queries:
 * the URL parser would otherwise expand them into IPv4 shorthand hosts.
 */
function isNumericShorthandHost(host: string): boolean {
  const hostname = host.replace(/:\d+$/u, "");
  return /^[\d.]+$/u.test(hostname) && !/^(?:\d{1,3}\.){3}\d{1,3}$/u.test(hostname);
}

/** Local editing state follows authoritative navigation events without polling. */
export function installWorkspaceWebAddress(
  input: HTMLInputElement,
  form: HTMLFormElement,
  navigate: (url: string) => void,
  validationChanged: (reason: "empty" | "invalid" | null) => void = () => {}
): (url: string) => void {
  let committedUrl = "";
  let composing = false;
  let firstPointer: { x: number; y: number; dragged: boolean } | null = null;
  const clearError = () => {
    input.removeAttribute("aria-invalid");
    input.removeAttribute("title");
    validationChanged(null);
  };
  const restore = () => {
    input.value = displayWorkspaceWebUrl(committedUrl);
    clearError();
  };
  input.addEventListener("focus", () => { input.value = isWorkspaceStartUrl(committedUrl) ? "" : committedUrl; });
  input.addEventListener("pointerdown", (event) => {
    firstPointer = event.button === 0 && document.activeElement !== input
      ? { x: event.clientX, y: event.clientY, dragged: false } : null;
  });
  input.addEventListener("pointermove", (event) => {
    if (firstPointer && Math.hypot(event.clientX - firstPointer.x, event.clientY - firstPointer.y) > 4) {
      firstPointer.dragged = true;
    }
  });
  input.addEventListener("pointercancel", () => { firstPointer = null; });
  input.addEventListener("click", (event) => {
    if (firstPointer && !firstPointer.dragged && event.detail === 1) input.select();
    firstPointer = null;
  });
  input.addEventListener("blur", () => { firstPointer = null; restore(); });
  input.addEventListener("input", clearError);
  input.addEventListener("compositionstart", () => { composing = true; });
  input.addEventListener("compositionend", () => { composing = false; });
  input.addEventListener("keydown", (event) => {
    if (event.isComposing || composing || event.keyCode === 229) {
      if (event.key === "Enter") event.preventDefault();
      return;
    }
    if (event.key !== "Escape") return;
    restore();
    input.blur();
    event.preventDefault();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (composing) return;
    const destination = resolveWorkspaceWebAddress(input.value);
    if (!destination) {
      input.setAttribute("aria-invalid", "true");
      validationChanged(input.value.trim() ? "invalid" : "empty");
      return;
    }
    clearError();
    navigate(destination);
  });
  return (url) => {
    committedUrl = url;
    if (document.activeElement !== input) restore();
  };
}
