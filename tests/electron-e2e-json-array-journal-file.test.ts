import { mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { JsonArrayJournalFile } from "../src/electron/e2e/jsonArrayJournalFile";

const directories: string[] = [];
let directory = "";

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "rion-e2e-journal-"));
  directories.push(directory);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.resetModules();
  await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

const observation = (sequence: number) => ({
  details: sequence % 3 === 0 ? { nested: [{ label: `分頁 ${sequence} \u{1f3ae}` }], text: "]\n" } : undefined,
  sequence
});
const journalText = (entries: readonly unknown[]) => `${JSON.stringify(entries, null, 2)}\n`;

describe("desktop E2E evidence journal file", () => {
  it("leaves the same bytes after every append as serializing the whole journal", async () => {
    const path = join(directory, "journal.json");
    const journal = new JsonArrayJournalFile(path, 100);
    const retained: unknown[] = [];
    for (let sequence = 1; sequence <= 20; sequence += 1) {
      const entry = observation(sequence);
      retained.push(entry);
      journal.append(entry, retained);
      expect(await readFile(path, "utf8")).toBe(journalText(retained));
    }
  });

  it("keeps entries the memory bound dropped until it compacts to the retained ones", async () => {
    const path = join(directory, "journal.json");
    const journal = new JsonArrayJournalFile(path, 4);
    const retained: unknown[] = [];
    const written: number[][] = [];
    for (let sequence = 1; sequence <= 6; sequence += 1) {
      const entry = { sequence };
      retained.push(entry);
      if (retained.length > 2) retained.shift();
      journal.append(entry, retained);
      written.push((JSON.parse(await readFile(path, "utf8")) as { sequence: number }[])
        .map(candidate => candidate.sequence));
    }
    expect(written).toEqual([[1], [1, 2], [1, 2, 3], [1, 2, 3, 4], [4, 5], [4, 5, 6]]);
  });

  it("replaces the journal of an earlier process and recovers from a failed append", async () => {
    const path = join(directory, "journal.json");
    await writeFile(path, journalText([{ sequence: 99 }, { sequence: 100 }]));
    const journal = new JsonArrayJournalFile(path, 100);
    const retained: unknown[] = [{ sequence: 1 }];
    journal.append(retained[0], retained);
    expect(await readFile(path, "utf8")).toBe(journalText(retained));

    await unlink(path);
    retained.push({ sequence: 2 });
    expect(() => journal.append(retained[1], retained)).toThrow("ENOENT");
    retained.push({ sequence: 3 });
    journal.append(retained[2], retained);
    expect(await readFile(path, "utf8")).toBe(journalText(retained));
  });

  it("makes each Core flow observation durable before the observed call continues", async () => {
    vi.stubEnv("RION_STUDIO_E2E_ARTIFACT_DIR", directory);
    vi.doMock("electron", () => ({}));
    const { appendCoreFlowObservation } = await import("../src/electron/e2e/coreFlowDiagnosticsObserver");
    for (const status of ["started", "completed"] as const) {
      appendCoreFlowObservation({ boundary: "command", identity: "appSnapshot:1", status, type: "appSnapshot" });
    }
    const path = join(directory, "electron-core-flow-observations.json");
    expect(await readFile(path, "utf8")).toBe(journalText([
      { boundary: "command", identity: "appSnapshot:1", status: "started", type: "appSnapshot", sequence: 1 },
      { boundary: "command", identity: "appSnapshot:1", status: "completed", type: "appSnapshot", sequence: 2 }
    ]));
  });
});
