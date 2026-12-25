import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {
  assertPublicReleaseNotesSafe,
  sanitizePublicReleaseNotes
} from "./sanitizePublicReleaseNotes.mjs";

const GROUPS = [["feat", "New"], ["fix", "Fixed"], ["perf", "Faster"]];
const MAX_ENTRIES = 80;
const MAX_ENTRY_CHARACTERS = 200;

/**
 * Builds the plain text the app shows beside a downloaded update. It lists only
 * the commit types the public release notes already publish.
 */
export function updateNotesFromSubjects(subjects) {
  const entries = subjects.flatMap((subject) => {
    const match = /^(feat|fix|perf)(?:\([^)]*\))?!?:\s*(.+)$/u.exec(subject.trim());
    if (!match) return [];
    const text = match[2].replace(/\p{Cc}/gu, " ").trim();
    return text ? [{ type: match[1], text: [...text].slice(0, MAX_ENTRY_CHARACTERS).join("") }] : [];
  }).slice(0, MAX_ENTRIES);
  const groups = GROUPS.flatMap(([type, heading]) => {
    const lines = entries.filter((entry) => entry.type === type)
      .map(({ text }) => `- ${text[0].toUpperCase()}${text.slice(1)}`);
    return lines.length > 0 ? [`${heading}\n${lines.join("\n")}`] : [];
  });
  if (groups.length === 0) return "";
  const notes = sanitizePublicReleaseNotes(groups.join("\n\n"));
  assertPublicReleaseNotesSafe(notes);
  return notes;
}

export function readReleaseSubjects(version, directory = process.cwd()) {
  const git = (...args) => execFileSync("git", args, {
    cwd: directory, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]
  }).trim();
  let previousTag;
  try {
    // A rebuilt release already carries its own tag; notes start at the one before.
    previousTag = git(
      "describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", "--exclude", `v${version}`, "HEAD"
    );
  } catch {
    return [];
  }
  return git("log", "--no-merges", "--format=%s", `${previousTag}..HEAD`).split("\n");
}

async function runCli() {
  const [version, output] = process.argv.slice(2);
  if (!version || !output) {
    throw new Error("Usage: node scripts/createUpdateNotes.mjs <version> <output-notes>");
  }
  await writeFile(resolve(output), updateNotesFromSubjects(readReleaseSubjects(version)), "utf8");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
