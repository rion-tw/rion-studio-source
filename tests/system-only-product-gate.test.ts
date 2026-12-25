import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

describe("desktop shell migration gate", () => {
  const execute = promisify(execFile);

  it("is a required CI and signed-candidate check", async () => {
    const [packageJson, ci, release, preflight, buildWorkflow, candidate, gate] = await Promise.all([
      readFile("package.json", "utf8"),
      readFile(".github/workflows/ci.yml", "utf8"),
      readFile(".github/workflows/release.yml", "utf8"),
      readFile(".github/workflows/desktop-release-preflight.yml", "utf8"),
      readFile(".github/workflows/desktop-release-build.yml", "utf8"),
      readFile(".github/workflows/desktop-release-candidate.yml", "utf8"),
      readFile("scripts/verifySystemOnlyProduct.mjs", "utf8")
    ]);
    const build = buildWorkflow.slice(
      buildWorkflow.indexOf("  build:"),
      buildWorkflow.indexOf("  manifest:")
    );

    expect(packageJson).toContain(
      '"verify:system-only": "node scripts/verifySystemOnlyProduct.mjs"'
    );
    expect(ci).toContain("pnpm run verify:system-only");
    expect(release).toContain("- await-preflight");
    expect(preflight).toContain("- verify-upgrade-compatibility");
    expect(release).toContain("ref: ${{ needs.await-preflight.outputs.source_ref }}");
    expect(preflight).toContain("uses: ./.github/workflows/desktop-release-build.yml");
    expect(preflight).toContain("source_ref: ${{ needs.plan-release.outputs.source_ref }}");
    expect(buildWorkflow).toContain("source_ref:");
    expect(buildWorkflow).not.toContain("verified_sha:");
    expect(candidate).toContain("verified_sha:");
    expect(candidate).toContain("run_quality: ${{ github.event_name == 'workflow_dispatch' }}");
    expect(build).not.toContain("pnpm run verify:system-only");
    expect(gate).toContain("CdnCompatibilityManager");
    expect(gate).toContain("ExternalChrome");
    expect(gate).toContain("ChromeProfileImport");
    expect(gate).toContain("proxy_url");
    expect(gate).toContain("BrowserProxySettingsRecord");
    expect(gate).toContain("CoreEffectAction still exposes");
    // Every crate and both page layers ship; a listed subset silently exempts the rest.
    expect(gate.slice(gate.indexOf("const sourceRoots"), gate.indexOf("const forbiddenTokens")))
      .toMatch(/"crates",[^]*"src\/electron",\s*"src\/renderer",\s*"src\/shared"[^]*"\.js"[^]*"\.swift"/u);
    expect(gate).toContain("Electron renderer entry contains Tauri compatibility token");
    expect(gate).toContain("sole Electron runtime boundary");
  });

  it("executes the product gate instead of checking only source strings", async () => {
    await expect(execute(process.execPath, ["scripts/verifySystemOnlyProduct.mjs"], {
      cwd: process.cwd()
    })).resolves.toMatchObject({ stderr: "" });
  }, 10_000);

  it("pins Electron as the sole development and production shell", async () => {
    const [
      packageSource,
      cargo,
      workspace,
      electronConfig,
      tsconfig,
      runtimeVerifier
    ] = await Promise.all([
      readFile("package.json", "utf8"),
      readFile("Cargo.toml", "utf8"),
      readFile("pnpm-workspace.yaml", "utf8"),
      readFile("electron.vite.config.ts", "utf8"),
      readFile("tsconfig.json", "utf8"),
      readFile("scripts/verifyElectronRuntime.mjs", "utf8")
    ]);
    const packageJson = JSON.parse(packageSource) as {
      main?: string;
      scripts?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    expect(packageJson.main).toBe("./out/main/index.js");
    expect(packageJson.devDependencies).toMatchObject({
      electron: "45.8.2",
      "electron-builder": "26.18.0",
      "electron-vite": "6.0.0"
    });
    expect(packageJson.devDependencies).not.toHaveProperty("@electron/rebuild");
    expect(packageJson.scripts?.dev).toBe("pnpm run dev:electron");
    expect(packageJson.scripts?.build).toBe("pnpm run build:electron");
    expect(packageJson.scripts?.["dev:electron"]).toContain("build:electron:rust");
    expect(packageJson.scripts?.["build:electron"]).toContain("electron-vite build");
    expect(packageJson.scripts?.["verify:electron-runtime"])
      .toBe("node scripts/verifyElectronRuntime.mjs");

    expect(cargo).toContain('"crates/rion-node"');
    expect(cargo).toContain("napi = { version = \"=3.18.0\"");
    expect(workspace).toContain("electron: true");
    expect(workspace).toContain("electron-winstaller: true");
    expect(electronConfig).toContain('"src/electron/main/index.ts"');
    expect(electronConfig).toContain('"src/electron/preload/index.ts"');
    expect(electronConfig).toContain('entryFileNames: "[name].cjs"');
    expect(electronConfig.match(/external: \["electron"\]/gu)).toHaveLength(2);
    expect(tsconfig).toContain('"./tsconfig.electron.json"');
    expect(runtimeVerifier).toContain('chrome: "156.0.8078.159"');
    expect(runtimeVerifier).toContain('electron: "45.8.2"');
    expect(runtimeVerifier).toContain('modules: "150"');
    expect(runtimeVerifier).toContain('napi: "10"');
    expect(runtimeVerifier).toContain('node: "24.24.0"');
    expect(await readFile("src/electron/main/chromiumExtensionSessions.ts", "utf8"))
      .not.toContain("session.setProxy");
    expect(runtimeVerifier).toContain("mkdtemp");
  });

  it.each(["remote-debugging-port", "remote-debugging-pipe"])(
    "rejects a negative fixture that reintroduces %s",
    async (switchName) => {
    const directory = await mkdtemp(join(tmpdir(), "rion-system-only-negative-"));
    const fixture = join(directory, "retired-runtime.ts");
    try {
      await writeFile(fixture, `export const argument = "${switchName}";\n`);
      await expect(execute(process.execPath, [
        "scripts/verifySystemOnlyProduct.mjs",
        "--probe",
        fixture
      ], { cwd: process.cwd() })).rejects.toMatchObject({
        stderr: expect.stringContaining(switchName)
      });
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
    }
  );

  it.each([
    ["renderer raw proxy flag", 'export const argument = "--proxy-server=http://127.0.0.1:9";\n', "--proxy-server"],
    ["Electron proxy API", "export const apply = session.setProxy;\n", "session.setProxy"],
    ["unapproved native proxy property", "void apply(id store) { store.proxyConfigurations = nil; }\n", "proxyConfigurations"]
  ])("rejects retired %s anywhere", async (_name, source, token) => {
    const directory = await mkdtemp(join(tmpdir(), "rion-proxy-negative-"));
    const fixture = join(directory, "proxy-fixture.ts");
    try {
      await writeFile(fixture, source);
      await expect(execute(process.execPath, [
        "scripts/verifySystemOnlyProduct.mjs",
        "--probe",
        fixture
      ], { cwd: process.cwd() })).rejects.toMatchObject({
        stderr: expect.stringContaining(token)
      });
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
});
