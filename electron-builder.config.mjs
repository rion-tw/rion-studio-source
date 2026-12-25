/**
 * @typedef {import("electron-builder").Configuration} Configuration
 */

import process from "node:process";

import { MACOS_GAME_MODE_CATEGORY } from
  "./scripts/electronMacosGameModeBundle.mjs";
import { ELECTRON_RENDERER_DOCUMENTS } from "./scripts/verifyElectronRendererBundle.mjs";
import { EXPECTED_ELECTRON_RUNTIME } from "./scripts/verifyElectronRuntime.mjs";

export const ELECTRON_PACKAGE_OUTPUT = "release/electron";
export { ELECTRON_RENDERER_DOCUMENTS };

export const PRODUCTION_ELECTRON_FUSES = Object.freeze({
  runAsNode: false,
  enableNodeOptionsEnvironmentVariable: false,
  enableNodeCliInspectArguments: false,
  enableEmbeddedAsarIntegrityValidation: true,
  onlyLoadAppFromAsar: true
});

const packageVersion = process.env.RION_STUDIO_ELECTRON_PACKAGE_VERSION?.trim();
if (
  packageVersion !== undefined &&
  !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(packageVersion)
) {
  throw new Error("RION_STUDIO_ELECTRON_PACKAGE_VERSION must be a semantic version.");
}

// Level 9 compresses the macOS update archive on one thread for over two minutes
// to save 0.8% (145s against 23s for 301 MB). Windows keeps the default because
// the setting would also reach its NSIS installer, whose size budget is half.
if (process.platform === "darwin") {
  process.env.ELECTRON_BUILDER_COMPRESSION_LEVEL ??= "5";
}

/** @satisfies {Configuration} */
const electronBuilderConfiguration = {
  appId: "com.rionstudio.launcher",
  productName: "Rion Studio",
  electronVersion: EXPECTED_ELECTRON_RUNTIME.electron,
  directories: {
    buildResources: "build",
    output: ELECTRON_PACKAGE_OUTPUT
  },
  files: [
    {
      from: "out/main",
      to: "out/main",
      filter: ["**/*"]
    },
    {
      from: "out/preload",
      to: "out/preload",
      filter: ["**/*"]
    },
    {
      from: "out/renderer",
      to: "out/renderer",
      filter: ["**/*"]
    },
    "package.json",
    "LICENSE",
    "TRADEMARKS.md",
    {
      from: "docs/legal",
      to: "docs/legal",
      filter: ["THIRD_PARTY_NOTICES.md"]
    },
    {
      from: "third_party/electron-chrome-extensions",
      to: "third_party/electron-chrome-extensions",
      filter: ["LICENSE-GPL", "RION-PROVENANCE.md"]
    },
    "!node_modules/@tauri-apps/api",
    "!node_modules/@tauri-apps/api/**/*",
    "!**/*.map"
  ],
  extraMetadata: {
    main: "out/main/index.js",
    ...(packageVersion ? { version: packageVersion } : {})
  },
  asar: true,
  npmRebuild: false,
  nodeGypRebuild: false,
  buildDependenciesFromSource: false,
  electronFuses: PRODUCTION_ELECTRON_FUSES,
  publish: null,
  mac: {
    category: MACOS_GAME_MODE_CATEGORY,
    extendInfo: {
      LSSupportsGameMode: true
    },
    target: [
      { target: "dmg", arch: ["arm64"] },
      { target: "tar.gz", arch: ["arm64"] }
    ],
    artifactName: "Rion.Studio-mac.app.${ext}",
    extraResources: [
      {
        from: "build/native/darwin-arm64/rion-core.node",
        to: "native/rion-core.node"
      },
      {
        from: "build/icon.png",
        to: "icons/rion-studio.png"
      }
    ],
    icon: "build/icon.icns",
    identity: "-",
    hardenedRuntime: false,
    gatekeeperAssess: false,
    notarize: false,
    minimumSystemVersion: "14.0"
  },
  dmg: {
    artifactName: "Rion.Studio-mac.dmg",
    sign: false,
    writeUpdateInfo: false
  },
  win: {
    target: [{ target: "nsis", arch: ["x64"] }],
    artifactName: "Rion.Studio-win.${ext}",
    extraResources: [
      {
        from: "build/native/win32-x64/rion-core.node",
        to: "native/rion-core.node"
      },
      {
        from: "build/icon.ico",
        to: "icons/rion-studio.ico"
      }
    ],
    icon: "build/icon.ico",
    requestedExecutionLevel: "asInvoker",
    signExecutable: false,
    signtoolOptions: null,
    azureSignOptions: null
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    include: "electron-installer.nsh",
    deleteAppDataOnUninstall: false,
    differentialPackage: false
  }
};

export default electronBuilderConfiguration;
