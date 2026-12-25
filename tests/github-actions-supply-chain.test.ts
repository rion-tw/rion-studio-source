import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const approvedActions = new Map([
  ["Swatinem/rust-cache", "d1527c8f67ef9af357290475d4af4b0fab8f12e0"],
  ["actions/attest-build-provenance", "4d101475d8b20a2381f78447822ac1eab6504dd8"],
  ["actions/checkout", "3d3c42e5aac5ba805825da76410c181273ba90b1"],
  ["actions/create-github-app-token", "acaece7d8da19e4b5d04e168913c70a76932682e"],
  ["actions/download-artifact", "9000827ccba6bdab643e8b6fd33ac0654aef8333"],
  ["actions/setup-node", "8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce"],
  ["actions/upload-artifact", "cf430e030ddbb5b0abf93d22962f4752f3646cd9"],
  ["pnpm/action-setup", "73e46992e05b19abd31f2f3c20e0e7370d762115"]
]);

describe("GitHub Actions supply chain", () => {
  it("pins every external action to an approved full commit SHA", async () => {
    const workflowDirectory = ".github/workflows";
    const workflowNames = (await readdir(workflowDirectory))
      .filter((name) => name.endsWith(".yml"))
      .sort();
    const references: Array<{ file: string; reference: string }> = [];

    for (const name of workflowNames) {
      const source = await readFile(join(workflowDirectory, name), "utf8");
      for (const line of source.split(/\r?\n/)) {
        const match = /^\s*uses:\s*([^\s#]+)/.exec(line);
        if (match?.[1] && !match[1].startsWith("./")) {
          references.push({ file: name, reference: match[1] });
        }
      }
    }

    expect(references.length).toBeGreaterThan(0);
    for (const { file, reference } of references) {
      const match = /^([^@]+)@([0-9a-f]{40})$/.exec(reference);
      expect(match, `${file}: ${reference} must use a full commit SHA`).not.toBeNull();
      const [, action, sha] = match ?? [];
      expect(approvedActions.get(action ?? ""), `${file}: ${action} is not approved`).toBe(sha);
    }
  });
});
