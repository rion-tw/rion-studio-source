// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type JSX, useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { AppDialog } from "../src/renderer/src/components/AppDialog";
import { AppToast } from "../src/renderer/src/components/AppToast";
import { PortableExportDialog } from "../src/renderer/src/features/settings/PortableSettingsDialogs";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";

const t: Translator = (key) => en[key];
const all = { games: true, gameWindows: true, launchWorkspaces: true, macros: true, preferences: true, roles: true };
const showPopover = vi.fn();
const hidePopover = vi.fn();

beforeAll(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    close: { configurable: true, value(this: HTMLDialogElement) { this.removeAttribute("open"); } },
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.setAttribute("open", "");
        this.querySelector<HTMLElement>("button")?.focus();
      }
    }
  });
  Object.defineProperties(HTMLElement.prototype, {
    hidePopover: { configurable: true, value: hidePopover },
    showPopover: { configurable: true, value: showPopover }
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("portable data dialogs", () => {
  it("opens as a native modal, closes with Escape, and returns focus to its opener", () => {
    render(<Harness isBusy={false} />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);

    const dialog = screen.getByRole("dialog", { name: en["settings.exportSelectionTitle"] });
    expect(dialog.tagName).toBe("DIALOG");
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(dialog.contains(document.activeElement)).toBe(true);

    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("ignores Escape while the export is running", () => {
    render(<Harness isBusy />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    const dialog = screen.getByRole("dialog");
    // Chromium force-closes on a repeated Escape unless close requests are off.
    expect(dialog.getAttribute("closedby")).toBe("none");
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.getByRole("dialog")).toBe(dialog);
  });
});

describe("app dialog", () => {
  function DialogHarness({ keepMounted }: { keepMounted: boolean }): JSX.Element {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Open</button>
        {open || keepMounted ? (
          <AppDialog isOpen={open} title="Usage" onClose={() => setOpen(false)}>
            <button type="button" onClick={() => setOpen(false)}>Done</button>
          </AppDialog>
        ) : null}
      </>
    );
  }

  it.each([false, true])("returns focus to its opener when it closes (kept mounted: %s)", (keepMounted) => {
    render(<DialogHarness keepMounted={keepMounted} />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Usage" });
    expect(dialog.contains(document.activeElement)).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(dialog.hasAttribute("open")).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("ignores the close event of a dialog that is open again", () => {
    const onClose = vi.fn();
    render(<AppDialog isOpen title="Usage" onClose={onClose}>Text</AppDialog>);
    const dialog = screen.getByRole<HTMLDialogElement>("dialog");
    fireEvent(dialog, new Event("close"));
    expect(onClose).not.toHaveBeenCalled();
    dialog.close();
    fireEvent(dialog, new Event("close"));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("app toast", () => {
  it("joins the top layer only while a modal dialog covers the page", () => {
    const { unmount } = render(<AppToast tone="error" message="Export failed" />);
    expect(showPopover).not.toHaveBeenCalled();
    unmount();

    render(<Harness isBusy={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    const toast = render(<AppToast tone="error" message="Export failed" />);
    expect(showPopover).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert").textContent).toBe("Export failed");
    toast.unmount();
    expect(hidePopover).toHaveBeenCalledOnce();
  });
});

function Harness({ isBusy }: { isBusy: boolean }): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open</button>
      {open ? (
        <PortableExportDialog
          availability={all}
          counts={{ gameCount: 1, gameWindowCount: 1, macroCount: 1, roleCount: 1, workspaceCount: 1 }}
          isBusy={isBusy}
          selection={all}
          t={t}
          onCancel={() => setOpen(false)}
          onChange={vi.fn()}
          onConfirm={vi.fn()}
        />
      ) : null}
    </>
  );
}
