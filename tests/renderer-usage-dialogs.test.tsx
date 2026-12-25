// @vitest-environment jsdom

import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatPlayTime } from "../src/renderer/src/features/dashboard/dashboardUtils";
import { PlayTimeDialog } from "../src/renderer/src/features/dashboard/PlayTimeDialog";
import { ResourceUsageDialog } from "../src/renderer/src/features/dashboard/ResourceUsageDialog";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import type { Role } from "../src/shared/types";

const t: Translator = (key) => en[key] ?? key;
const roles = [{ id: "a", name: "Mage" }, { id: "b", name: "Archer" }] as Role[];
const MINUTE = 60_000;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function table(): string[][] {
  return within(screen.getByRole("table")).getAllByRole("row")
    .map((row) => [...row.children].map((cell) => cell.textContent ?? ""));
}

describe("play time", () => {
  it("writes minutes and hours", () => {
    expect(formatPlayTime(59_999, t)).toBe("0 min");
    expect(formatPlayTime(59 * MINUTE, t)).toBe("59 min");
    expect(formatPlayTime(125 * MINUTE, t)).toBe("2 h 5 min");
  });

  it("lists existing roles by this week's time", async () => {
    const totals = (today: number, week: number, total: number) =>
      ({ todayMs: today * MINUTE, weekMs: week * MINUTE, totalMs: total * MINUTE });
    Object.assign(window, { rionStudio: { getPlayTimeSummary: async () => ({
      overall: totals(10, 90, 600),
      roles: [
        { roleId: "a", totals: totals(0, 30, 500) },
        { roleId: "deleted", totals: totals(9, 99, 999) },
        { roleId: "b", totals: totals(10, 60, 100) }
      ]
    }) } });
    render(<PlayTimeDialog roles={roles} t={t} onClose={vi.fn()} onError={vi.fn()} />);
    await screen.findByRole("table");
    expect(table()).toEqual([
      ["Role", "Today", "7 days", "All time"],
      ["Archer", "10 min", "1 h 0 min", "1 h 40 min"],
      ["Mage", "0 min", "30 min", "8 h 20 min"],
      ["You", "10 min", "1 h 30 min", "10 h 0 min"]
    ]);
  });
});

describe("resource usage", () => {
  it("samples only while the dialog is open", async () => {
    vi.useFakeTimers();
    const usage = (cpuPercent: number, memoryBytes: number) => ({ cpuPercent, memoryBytes });
    const getResourceUsage = vi.fn(async () => ({
      roles: [{ roleId: "a", ...usage(1.25, 1024 ** 2) }, { roleId: "b", ...usage(8, 1024 ** 3) }],
      graphics: usage(4, 2 * 1024 ** 2),
      total: usage(20, 3 * 1024 ** 3)
    }));
    Object.assign(window, { rionStudio: { getResourceUsage } });
    const view = render(<ResourceUsageDialog roles={roles} t={t} onClose={vi.fn()} onError={vi.fn()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByRole("table")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(table()).toEqual([
      ["Role", "CPU", "Memory"],
      ["Archer", "8.0%", "1.0 GB"],
      ["Mage", "1.3%", "1.0 MB"],
      ["Graphics (shared by all roles)", "4.0%", "2.0 MB"],
      ["Rion Studio total", "20.0%", "3.0 GB"]
    ]);
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(getResourceUsage).toHaveBeenCalledTimes(3);
    view.unmount();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(getResourceUsage).toHaveBeenCalledTimes(3);
  });

  it("stops and reports when the system refuses a sample", async () => {
    vi.useFakeTimers();
    const failure = new Error("metrics unavailable");
    const getResourceUsage = vi.fn().mockRejectedValue(failure);
    const onError = vi.fn();
    Object.assign(window, { rionStudio: { getResourceUsage } });
    render(<ResourceUsageDialog roles={roles} t={t} onClose={vi.fn()} onError={onError} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
    expect(getResourceUsage).toHaveBeenCalledOnce();
  });
});
