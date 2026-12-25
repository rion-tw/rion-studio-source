import type { Session } from "electron";
import { installWorkspaceWebDrmFixture } from "./workspaceWebDrmFixture";
import { writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import { ChromiumGlobalWebSessionRegistry } from
  "../main/chromiumGlobalWebSessionRegistry";
import { ChromiumRoleSessionRegistry } from
  "../main/chromiumRoleSessionRegistry";
import {
  readChromiumSessionSecurityPolicyJournal,
  type ChromiumSecuritySessionPort
} from "../main/chromiumSecurityPolicy";
import type { ElectronDesktopE2eWorkspaceWebSecurityPolicyInspection } from
  "./workspaceWebSecurityPolicyInspection";

const owners = new Map<string, Readonly<{
  generation: number;
  session: ChromiumSecuritySessionPort;
}>>();
const observations: ElectronDesktopE2eWorkspaceWebSecurityPolicyInspection[] = [];
const downloadSessions = new WeakSet<Session>();

let artifactDirectory: string | undefined;
let installed = false;

function writeObservations(): void {
  if (!artifactDirectory || !isAbsolute(artifactDirectory)) return;
  writeFileSync(
    join(artifactDirectory, "electron-workspace-web-security-policy.json"),
    `${JSON.stringify(observations, null, 2)}\n`
  );
}

/**
 * WebDriver cannot reach the operating system's save dialog. A download the
 * product policy already accepted is written into the phase directory instead;
 * a blocked one stays blocked.
 */
function saveAcceptedDownloads(session: Session): void {
  const directory = artifactDirectory;
  if (!directory || !isAbsolute(directory) || downloadSessions.has(session)) return;
  downloadSessions.add(session);
  session.on("will-download", (event, item) => {
    if (event.defaultPrevented) return;
    item.setSavePath(join(directory, "workspace-web-download.txt"));
  });
}

/** Observes exact global-Web Session ownership without adding a control path. */
export function installWorkspaceWebSecurityPolicyObserver(
  outputDirectory: string | undefined
): void {
  if (installed) return;
  installed = true;
  artifactDirectory = outputDirectory;
  const sessions = ChromiumGlobalWebSessionRegistry.prototype;
  const originalAcquireSurface = sessions.acquireSurface;
  const originalReleaseSurface = sessions.releaseSurface;
  sessions.acquireSurface = function (surfaceId, generation, profile) {
    const lease = originalAcquireSurface.call(this, surfaceId, generation, profile);
    installWorkspaceWebDrmFixture(lease.session as Session);
    saveAcceptedDownloads(lease.session as Session);
    owners.set(surfaceId, Object.freeze({ generation, session: lease.session }));
    return lease;
  };
  sessions.releaseSurface = async function (lease) {
    const released = await originalReleaseSurface.call(this, lease);
    const owner = owners.get(lease.surfaceId);
    if (released && owner?.session === lease.session &&
        owner.generation === lease.surfaceGeneration) {
      owners.delete(lease.surfaceId);
    }
    return released;
  };
  const roleSessions = ChromiumRoleSessionRegistry.prototype;
  const originalEnsure = roleSessions.ensure;
  roleSessions.ensure = function (roleId, rolePaths) {
    const handle = originalEnsure.call(this, roleId, rolePaths);
    installWorkspaceWebDrmFixture(handle.session as Session);
    return handle;
  };
}

export function readWorkspaceWebSecurityPolicy(
  workspace: Readonly<{ windowId: string; web: Readonly<{
    surfaceId: string; generation: number; contentProfilePath: string;
  }> }>,
  recordObservation = true
): ElectronDesktopE2eWorkspaceWebSecurityPolicyInspection {
  const owner = owners.get(workspace.web.surfaceId);
  if (!owner || owner.generation !== workspace.web.generation) {
    throw new Error(
      `Workspace Web ${workspace.windowId} has no exact live security-policy Session owner.`
    );
  }
  const journal = readChromiumSessionSecurityPolicyJournal(owner.session);
  if (!journal || journal.sessionStoragePath !== workspace.web.contentProfilePath) {
    throw new Error(
      `Workspace Web ${workspace.windowId} lost its exact security-policy Session journal.`
    );
  }
  const inspection = Object.freeze({
    contentProfilePath: workspace.web.contentProfilePath,
    generation: workspace.web.generation,
    observations: Object.freeze(journal.observations.map((observation) =>
      Object.freeze({ ...observation })
    )) as ElectronDesktopE2eWorkspaceWebSecurityPolicyInspection["observations"],
    policyVersion: journal.policyVersion,
    sessionStoragePath: journal.sessionStoragePath,
    surfaceId: workspace.web.surfaceId,
    windowId: workspace.windowId
  } satisfies ElectronDesktopE2eWorkspaceWebSecurityPolicyInspection);
  if (recordObservation) {
    const prior = observations.at(-1);
    if (JSON.stringify(prior) !== JSON.stringify(inspection)) observations.push(inspection);
    writeObservations();
  }
  return inspection;
}
