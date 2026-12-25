// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RoleFormState } from "../src/renderer/src/app/types";
import { ConfirmationContext } from "../src/renderer/src/components/confirmation";
import { useRoleWorkflow } from "../src/renderer/src/hooks/useRoleWorkflow";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import type { Role } from "../src/shared/types";

const t: Translator = (key) => en[key] ?? key;
const healer = role("healer", ["support"]);
const knight = role("knight", ["front", "main"]);

afterEach(() => Reflect.deleteProperty(window, "rionStudio"));

describe("useRoleWorkflow", () => {
  it("opens the selected roles one after another and names every failure", async () => {
    const order: string[] = [];
    const launchRole = vi.fn(async (roleId: string) => {
      order.push(`start ${roleId}`);
      await Promise.resolve();
      order.push(`end ${roleId}`);
      if (roleId !== "healer") throw new Error("offline");
      return { accepted: true };
    });
    const { reportError, result } = setup({ launchRole }, [healer, knight, role("mage")]);
    await act(() => result.current.handleLaunchMany([healer, knight, role("mage")]));
    expect(order).toEqual([
      "start healer", "end healer", "start knight", "end knight", "start mage", "end mage"
    ]);
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: "1 succeeded, 2 failed: knight, mage" })
    );
    expect(result.current.busyRoleIds.size).toBe(0);
  });

  it("stops only the selected roles and refuses a role that is still busy", async () => {
    let finishStop!: () => void;
    const pending = new Promise<void>((resolve) => { finishStop = resolve; });
    const stopRole = vi.fn(() => pending);
    const { result, setNotice } = setup({ stopRole });
    let first!: Promise<void>;
    act(() => { first = result.current.handleStopMany([healer]); });
    expect(result.current.busyRoleIds.has("healer")).toBe(true);
    await act(() => result.current.handleStopMany([healer, knight]));
    expect(setNotice).toHaveBeenLastCalledWith(en["operations.busyRetry"]);
    await act(async () => {
      finishStop();
      await first;
    });
    expect(stopRole).toHaveBeenCalledExactlyOnceWith("healer");
  });

  it("restarts one role and reports a refusal", async () => {
    const failure = new Error("closing");
    const restartRole = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure);
    const { reportError, result } = setup({ restartRole });
    await act(() => result.current.handleRestart("healer"));
    expect(reportError).not.toHaveBeenCalled();
    await act(() => result.current.handleRestart("healer"));
    expect(restartRole.mock.calls).toEqual([["healer"], ["healer"]]);
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure);
  });

  it("narrows the list by tag and drops a filter whose last tag is gone", () => {
    const { rerender, result } = setup({});
    act(() => result.current.setTagFilter("MAIN"));
    expect(result.current.filteredRoles).toEqual([knight]);
    rerender({ roles: [healer, { ...knight, tags: ["front"] }] });
    expect(result.current.tagFilter).toBe("");
    expect(result.current.filteredRoles).toHaveLength(2);
    act(() => result.current.setQuery("support"));
    expect(result.current.filteredRoles).toEqual([healer]);
  });

  it("offers to undo a deletion only when something was deleted", async () => {
    const deleteRoles = vi.fn()
      .mockResolvedValueOnce({ deletedIds: ["healer"], skipped: [] })
      .mockResolvedValueOnce({ deletedIds: [], skipped: [] });
    const { result, setNotice } = setup({ deleteRoles });
    await act(() => result.current.handleDeleteMany([healer]));
    expect(setNotice).toHaveBeenLastCalledWith(expect.any(String), { canUndo: true });
    await act(() => result.current.handleDeleteMany([knight]));
    expect(setNotice).toHaveBeenLastCalledWith(expect.any(String), { canUndo: false });
  });

  it("sends page settings only when they changed", async () => {
    const updateRole = vi.fn(async (_id: string, _input: object) => healer);
    const { result } = setup({ updateRole });
    const form: RoleFormState = { ...healer, pageSettings: { originalFonts: false } };
    await act(() => result.current.saveRole(form));
    expect(updateRole.mock.lastCall?.[1]).not.toHaveProperty("pageSettings");
    await act(() => result.current.saveRole({ ...form, pageSettings: { originalFonts: true } }));
    expect(updateRole.mock.lastCall?.[1]).toMatchObject({
      pageSettings: { originalFonts: true },
      tags: ["support"]
    });
  });
});

function setup(api: Readonly<Record<string, unknown>>, roles: Role[] = [healer, knight]) {
  Object.defineProperty(window, "rionStudio", { configurable: true, value: api });
  const reportError = vi.fn();
  const setNotice = vi.fn();
  const hook = renderHook(({ roles }: { roles: Role[] }) => useRoleWorkflow({
    beginErrorOperation: () => reportError,
    gameNamesById: new Map([["game-1", "Game"]]),
    roles,
    setNotice,
    statusByRole: new Map(),
    t
  }), { initialProps: { roles }, wrapper: Confirmed });
  return { ...hook, reportError, setNotice };
}

function Confirmed({ children }: { children: ReactNode }) {
  return (
    <ConfirmationContext.Provider value={() => Promise.resolve(true)}>
      {children}
    </ConfirmationContext.Provider>
  );
}

function role(id: string, tags?: string[]): Role {
  return {
    id,
    gameId: "game-1",
    name: id,
    launchUrl: "https://example.test/play",
    notes: "",
    ...(tags ? { tags } : {}),
    createdAt: "2026-07-15T00:00:00.000Z",
    updatedAt: "2026-07-15T00:00:00.000Z"
  };
}
