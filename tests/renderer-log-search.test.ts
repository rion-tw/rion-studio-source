import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { matchesLogSearch } from "../src/renderer/src/features/settings/logSearch";
import type { LogEntry } from "../src/shared/types";

function entry(id: string, message: string, overrides: Partial<LogEntry> = {}): LogEntry {
  return {
    id,
    timestamp: "2026-11-01T00:00:00.000Z",
    level: "info",
    source: "main",
    event: "macro.start",
    message,
    sessionId: "session-1",
    ...overrides
  };
}

const entries = [
  entry("1", "Café Macro_Start failed for Alice"),
  entry("2", "巨集執行失敗 ÉCOLE line\nnext"),
  entry("3", "Ñandú ǖ ά が strasse", { level: "warn", context: { roleName: "Bob" } }),
  entry("4", "error 42 occurred", { level: "error", error: { name: "Error", message: "disk full" } })
];

const queries = [
  "cafe", "CAFÉ", "macro", "macr", "macro start", "macro.start", "start failed", "failed alice",
  "執行", "巨集執行失敗", "ecole", "nnext", "line next", "nandu", "u", "ǖ", "α", "か", "が",
  "error", "err", "42", "disk full", "\"disk\" full", "...", "  alice  ", "level warn", "rolename bob"
];

describe("live log search", () => {
  it("matches the same rows as Core's FTS5 phrase query", () => {
    // Same schema shape and query binding as rion-core's log database.
    const database = new DatabaseSync(":memory:");
    database.exec("CREATE VIRTUAL TABLE log_entries_fts USING fts5(search_text)");
    const insert = database.prepare("INSERT INTO log_entries_fts(rowid, search_text) VALUES (?, ?)");
    for (const candidate of entries) insert.run(Number(candidate.id), JSON.stringify(candidate));
    const select = database.prepare(
      "SELECT rowid FROM log_entries_fts WHERE log_entries_fts MATCH ? ORDER BY rowid"
    );

    for (const query of queries) {
      const trimmed = query.trim();
      const backend = (select.all(`"${trimmed.replaceAll("\"", "\"\"")}"`) as Array<{ rowid: number }>)
        .map((row) => String(row.rowid));
      const live = entries.filter((candidate) => matchesLogSearch(candidate, query)).map(({ id }) => id);
      expect(live, query).toEqual(backend);
    }
    database.close();
  });

  it("does not substring-match partial tokens that a refresh would drop", () => {
    expect(matchesLogSearch(entries[0], "Macr")).toBe(false);
    expect(matchesLogSearch(entries[0], "macro start")).toBe(true);
    expect(matchesLogSearch(entries[0], "   ")).toBe(true);
    expect(matchesLogSearch(entries[0], "...")).toBe(false);
  });
});
