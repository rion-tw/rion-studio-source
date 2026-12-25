import { readdir, readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { scanEventTopologySources } from "../scripts/eventTopologyPolicy.mjs";

const emptyLedger = { schemaVersion: 1, exceptions: [] };

function exception(id: string, paths: string[]) {
  return {
    id,
    paths,
    mechanism: "test mechanism",
    authoritativeEvent: "test event",
    reason: "test reason",
    terminalOutcome: "test terminal outcome",
    cleanup: "test cleanup"
  };
}

describe("event topology source policy", () => {
  it("rejects unclassified production timers and control-flow workarounds", () => {
    const failures = scanEventTopologySources([
      {
        path: "src/renderer/src/example.ts",
        source: [
          "setInterval(refresh, 1000);",
          "setTimeout(refresh, 1000);",
          "await withTimeout(load(), 1000, 'failed');",
          "return Promise.race([load(), deadline]);",
          "const watchdog = startRepair();"
        ].join("\n")
      }
    ], emptyLedger);

    expect(failures).toHaveLength(5);
    expect(failures.join("\n")).toContain("setInterval");
    expect(failures.join("\n")).toContain("setTimeout");
    expect(failures.join("\n")).toContain("withTimeout");
    expect(failures.join("\n")).toContain("Promise.race");
    expect(failures.join("\n")).toContain("polling/watchdog/dirty-check");
  });

  it("allows presentation delay and committed-event coalescing only for one-shot timers", () => {
    const failures = scanEventTopologySources([
      {
        path: "src/renderer/src/example.tsx",
        source: [
          "// event-topology: presentation",
          "window.setTimeout(hideToast, 1000);",
          "// event-topology: coalesce",
          "setTimeout(flushNewestCommittedRevision, 200);"
        ].join("\n")
      }
    ], emptyLedger);

    expect(failures).toEqual([]);
  });

  it("requires a matching exception for recurring and generic timeout mechanisms", () => {
    const failures = scanEventTopologySources([
      {
        path: "src/renderer/src/example.ts",
        source: [
          "// event-topology: coalesce",
          "setInterval(refresh, 1000);",
          "// event-topology: presentation",
          "await withTimeout(load(), 1000, 'failed');"
        ].join("\n")
      }
    ], emptyLedger);

    expect(failures).toHaveLength(2);
    expect(failures.every((failure) => failure.includes("requires an event-topology exception")))
      .toBe(true);
  });

  it("accepts a source-local exception whose ledger path matches", () => {
    const id = "bounded-external-test";
    const path = "src/renderer/src/example.ts";
    const failures = scanEventTopologySources([
      {
        path,
        source: [
          `// event-topology-exception: ${id}`,
          "await withTimeout(load(), 1000, 'failed');"
        ].join("\n")
      }
    ], { schemaVersion: 1, exceptions: [exception(id, [path])] });

    expect(failures).toEqual([]);
  });

  it("rejects unknown, misplaced, and unused exception records", () => {
    const id = "bounded-external-test";
    const failures = scanEventTopologySources([
      {
        path: "src/renderer/src/example.ts",
        source: [
          "// event-topology-exception: unknown-test",
          "setTimeout(expire, 1000);",
          `// event-topology-exception: ${id}`,
          "setTimeout(expireAgain, 1000);"
        ].join("\n")
      }
    ], {
      schemaVersion: 1,
      exceptions: [exception(id, ["src/renderer/src/allowed.ts"])]
    });

    expect(failures.join("\n")).toContain("unknown event-topology exception unknown-test");
    expect(failures.join("\n")).toContain("does not allow this path");
    expect(failures.join("\n")).toContain(`${id} is unused`);
  });
});

describe("event topology source scope", () => {
  it("covers every shipped Electron layer and Rust crate", async () => {
    const directories = async (parent: string) =>
      (await readdir(new URL(`../${parent}/`, import.meta.url), { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => `${parent}/${entry.name}`);
    // src/electron/e2e is instrumentation; production builds exclude it.
    const layers = (await directories("src/electron")).filter((path) => path !== "src/electron/e2e");
    const crates = await directories("crates");
    expect(layers.length).toBeGreaterThan(1);
    expect(crates.length).toBeGreaterThan(1);

    const failures = scanEventTopologySources([
      ...layers.map((layer) => ({ path: `${layer}/example.ts`, source: "setInterval(refresh, 1000);" })),
      ...crates.map((crate) => ({ path: `${crate}/src/example.rs`, source: "let watchdog = start_repair();" })),
      {
        path: "crates/rion-appkit/native/macos/Example.mm",
        source: "[self startWatchdog]; // watchdog"
      }
    ], emptyLedger);
    expect(failures.map((failure) => failure.split(":")[0])).toEqual([
      ...layers.map((layer) => `${layer}/example.ts`),
      ...crates.map((crate) => `${crate}/src/example.rs`),
      "crates/rion-appkit/native/macos/Example.mm"
    ]);
  });
});

describe("event topology architecture contract", () => {
  it("documents event-bound completion as the default and contract version 22", async () => {
    const [agents, policy, runtimeContract, runtimeOperations] = await Promise.all([
      readFile(new URL("../AGENTS.md", import.meta.url), "utf8"),
      readFile(new URL("../docs/event-topology.md", import.meta.url), "utf8"),
      readFile(new URL("../docs/system-webview-runtime-contract.md", import.meta.url), "utf8"),
      readFile(
        new URL("../docs/contracts/system-runtime/operations-and-receipts.md", import.meta.url),
        "utf8"
      )
    ]);

    expect(agents).toContain("Normal correctness is event-bound");
    expect(policy).toContain("`EventBound` is the normal correctness policy");
    expect(policy).toContain("A deadline never means success");
    expect(runtimeContract).toContain("Contract version 22");
    expect(runtimeOperations).toContain("Event-bound work never terminalizes because time elapsed");
  });

  it("keeps the Rust runtime contract constant and every normative document in sync", async () => {
    const contractDirectory = new URL("../docs/contracts/system-runtime/", import.meta.url);
    const partNames = (await readdir(contractDirectory))
      .filter((name) => name.endsWith(".md"))
      .sort();
    const [rustContract, entryContract, ...parts] = await Promise.all([
      readFile(
        new URL(
          "../crates/rion-core/src/app/section_01_event_queue_capacity.rs",
          import.meta.url
        ),
        "utf8"
      ),
      readFile(new URL("../docs/system-webview-runtime-contract.md", import.meta.url), "utf8"),
      ...partNames.map((name) => readFile(new URL(name, contractDirectory), "utf8"))
    ]);
    const rustVersion = rustContract.match(/STABLE_SYSTEM_WEBVIEW_RUNTIME_CONTRACT_VERSION: u32 = (\d+);/u)?.[1];
    const entryVersion = entryContract.match(/^Contract version (\d+)\b/mu)?.[1];

    expect(rustVersion).toBeDefined();
    expect(entryVersion).toBe(rustVersion);
    expect(partNames.length).toBeGreaterThan(0);
    for (const [index, part] of parts.entries()) {
      expect(
        part.match(/System WebView Runtime Contract version (\d+)/u)?.[1],
        partNames[index]
      ).toBe(rustVersion);
    }
  });
});
