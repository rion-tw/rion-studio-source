import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { readReleaseSubjects, updateNotesFromSubjects } from "../scripts/createUpdateNotes.mjs";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("update notes", () => {
  it("lists only user-facing changes as plain text", () => {
    expect(updateNotesFromSubjects([
      "fix(electron): keep the window open",
      "chore: bump dependencies",
      "feat(macros)!: add drag steps",
      "test(e2e): wait for the row",
      "perf: load icons once",
      "fix: remove rion-tw/rion-studio-source from\u0007 logs"
    ])).toBe([
      "New", "- Add drag steps", "",
      "Fixed", "- Keep the window open", "- Remove Rion Studio from  logs", "",
      "Faster", "- Load icons once", ""
    ].join("\n"));
    expect(updateNotesFromSubjects(["chore: nothing to say", ""])).toBe("");
    expect(updateNotesFromSubjects(Array.from({ length: 200 }, () => `fix: ${"a".repeat(500)}`)).length)
      .toBeLessThan(64 * 1024);
  });

  it("starts after the previous release, also when the release is rebuilt from its own tag", () => {
    const directory = mkdtempSync(join(tmpdir(), "rion-update-notes-"));
    directories.push(directory);
    const git = (...args: string[]) => execFileSync("git", [
      "-c", "user.name=Test", "-c", "user.email=test@example.test", "-c", "commit.gpgsign=false",
      "-c", "tag.gpgsign=false", ...args
    ], { cwd: directory, stdio: "ignore" });
    const commit = (subject: string) => git("commit", "--allow-empty", "-m", subject);
    git("init");
    commit("feat: first");
    expect(readReleaseSubjects("1.0.0", directory)).toEqual([]);
    git("tag", "v1.0.0");
    commit("fix: second");
    commit("feat: third");
    expect(readReleaseSubjects("1.1.0", directory)).toEqual(["feat: third", "fix: second"]);
    git("tag", "v1.1.0");
    expect(readReleaseSubjects("1.1.0", directory)).toEqual(["feat: third", "fix: second"]);
  });
});
