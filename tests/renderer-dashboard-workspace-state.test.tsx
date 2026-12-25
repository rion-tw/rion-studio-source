// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import DashboardRoute from "../src/renderer/src/features/dashboard/DashboardRoute";
import type { Translator } from "../src/renderer/src/i18n";
import en from "../src/renderer/src/i18n/en.json";
import type {
  EmbeddedRuntimeState,
  LaunchWorkspace,
  Macro,
  MacroRunStatus,
  Role,
  RoleStatus
} from "../src/shared/types";

const t: Translator = (key) => en[key] ?? key;

afterEach(cleanup);

describe("Dashboard workspace state", () => {
  it("opens an existing role instead of exposing a stop action", () => {
    const role = createRole();
    const onLaunchRole = vi.fn();

    renderDashboard({
      embeddedRuntime: createRuntime([createRuntimeTab({ sourceId: role.id, type: "role" })]),
      onLaunchRole,
      role,
      status: { roleId: role.id, state: "running" }
    });

    expect(screen.queryByRole("button", { name: "Stop: Role One" })).toBeNull();
    const openButton = screen.getByRole("button", { name: "Open: Role One" });
    expect(openButton.querySelector(".lucide-app-window")).toBeTruthy();
    expect(openButton.querySelector(".lucide-play")).toBeNull();
    fireEvent.click(openButton);
    expect(onLaunchRole).toHaveBeenCalledWith(role.id);
  });

  it("stops every macro from the running list", () => {
    const onStopAllMacros = vi.fn();
    const role = createRole();
    renderDashboard({ embeddedRuntime: createRuntime([]), onStopAllMacros, role });
    expect(screen.queryByRole("button", { name: en["macros.stopAll"] })).toBeNull();
    cleanup();
    const startedAt = "2026-08-01T00:00:00.000Z";
    renderDashboard({
      embeddedRuntime: createRuntime([]),
      macroStatuses: [{ macroId: "macro-1", roleId: role.id, state: "running", startedAt, updatedAt: startedAt }],
      macros: [{
        id: "macro-1", enabled: true, name: "Heal", roleIds: [role.id], steps: [], repeat: { type: "once" },
        shortcutSourceScope: { type: "all_execution_roles" }, createdAt: startedAt, updatedAt: startedAt
      }],
      onStopAllMacros,
      role
    });
    fireEvent.click(screen.getByRole("button", { name: en["macros.stopAll"] }));
    expect(onStopAllMacros).toHaveBeenCalledOnce();
  });

  it("keeps a workspace launchable when its role is open in a separate role tab", () => {
    const role = createRole();
    const workspace = createWorkspace(role.id);
    const onLaunchWorkspace = vi.fn();

    renderDashboard({
      embeddedRuntime: createRuntime([createRuntimeTab({ sourceId: role.id, type: "role" })]),
      onLaunchWorkspace,
      role,
      status: { roleId: role.id, state: "running" },
      workspace
    });

    expect(screen.getByText("Ready to open")).toBeTruthy();
    expect(screen.queryByText("1 active")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open: Workspace One" })).toBeTruthy();

    const openButton = screen.getByRole("button", { name: "Open: Workspace One" });
    expect(openButton.querySelector(".lucide-app-window")).toBeTruthy();
    expect(openButton.querySelector(".lucide-play")).toBeNull();
    fireEvent.click(openButton);

    expect(onLaunchWorkspace).toHaveBeenCalledWith(workspace);
  });

  it("shows and opens a Web-only workspace without calling it a role", () => {
    const role = createRole();
    const workspace = createWebWorkspace();
    const onLaunchWorkspace = vi.fn();

    renderDashboard({
      embeddedRuntime: createRuntime(),
      onLaunchWorkspace,
      role,
      workspace
    });

    expect(screen.getByText("1 Website")).toBeTruthy();
    expect(screen.getAllByText("Ready to open")).toHaveLength(2);
    const openButton = screen.getByRole("button", { name: "Open: Web Workspace" });
    expect(openButton.hasAttribute("disabled")).toBe(false);
    fireEvent.click(openButton);
    expect(onLaunchWorkspace).toHaveBeenCalledWith(workspace);
  });

  it("keeps a saved empty workspace visible but not launchable", () => {
    const role = createRole();
    const workspace = createEmptyWorkspace();

    renderDashboard({
      embeddedRuntime: createRuntime(),
      role,
      workspace
    });

    expect(screen.getAllByText("Not configured")).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: "Open: Empty Workspace" }).hasAttribute("disabled")
    ).toBe(true);
  });

  it("opens the existing workspace tab instead of exposing a stop action", () => {
    const role = createRole();
    const workspace = createWorkspace(role.id);
    const onLaunchWorkspace = vi.fn();

    renderDashboard({
      embeddedRuntime: createRuntime([
        createRuntimeTab({ roleIds: [role.id], sourceId: workspace.id, type: "workspace" })
      ]),
      onLaunchWorkspace,
      role,
      status: { roleId: role.id, state: "running" },
      workspace
    });

    expect(screen.getAllByText("Running")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Stop: Workspace One" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open: Workspace One" }));

    expect(onLaunchWorkspace).toHaveBeenCalledWith(workspace);
  });

  it.each([
    ["wkwebview", "WKWebView"],
    ["webview2", "WebView2"]
  ] as const)("does not show %s in a role badge", (resolvedEngine, engineLabel) => {
    const role = createRole();

    renderDashboard({
      embeddedRuntime: createRuntime(),
      role,
      status: { roleId: role.id, state: "running", resolvedEngine }
    });

    expect(screen.getByText("Running")).toBeTruthy();
    expect(screen.queryByText(engineLabel)).toBeNull();
    expect(screen.queryByTitle(`Running with ${engineLabel}.`)).toBeNull();
  });
});

describe("Dashboard macro state", () => {
  it("labels a macro that is still stopping instead of calling it ready", () => {
    const role = createRole();
    renderDashboard({
      embeddedRuntime: createRuntime(),
      macros: [createMacro(role.id)],
      macroStatuses: [{
        roleId: role.id,
        macroId: "macro-1",
        state: "stopping",
        startedAt: "2026-08-01T00:00:00.000Z",
        updatedAt: "2026-08-01T00:00:01.000Z"
      }],
      role,
      status: { roleId: role.id, state: "running", automationState: "ready" }
    });

    const stopButton = screen.getByRole("button", { name: "Stop: Macro One" });
    expect(stopButton.hasAttribute("disabled")).toBe(true);
    expect(stopButton.previousElementSibling?.textContent).toBe("Stopping");
  });

  it.each([
    [undefined, "Not ready", en["macros.automationUnavailable"]],
    ["unavailable", "Restart required", en["macros.roleRestartRequired"]]
  ] as const)("keeps the %s automation badge short and explains it on the button", (automationState, badge, hint) => {
    const role = createRole();
    renderDashboard({
      embeddedRuntime: createRuntime(),
      macros: [createMacro(role.id)],
      role,
      status: { roleId: role.id, state: "running", automationState }
    });

    const startButton = screen.getByRole("button", { name: "Start: Macro One" });
    expect(startButton.previousElementSibling?.textContent).toBe(badge);
    expect(startButton.getAttribute("title")).toBe(hint);
  });
});

function renderDashboard({
  embeddedRuntime,
  macroStatuses = [],
  macros = [],
  onLaunchRole = vi.fn(),
  onLaunchWorkspace = vi.fn(),
  onStopAllMacros,
  role,
  status,
  workspace
}: {
  embeddedRuntime: EmbeddedRuntimeState;
  macroStatuses?: MacroRunStatus[];
  macros?: Macro[];
  onStopAllMacros?: () => void;
  onLaunchRole?: (roleId: string) => void;
  onLaunchWorkspace?: (workspace: LaunchWorkspace) => void;
  role: Role;
  status?: RoleStatus;
  workspace?: LaunchWorkspace;
}): void {
  render(
    <DashboardRoute
      embeddedRuntime={embeddedRuntime}
      gameCount={0}
      busyMacroIds={new Set()}
      busyRoleIds={new Set()}
      busyRunKeys={new Set()}
      busyWorkspaceIds={new Set()}
      macroStatusByRun={new Map(macroStatuses.map((run) => [`${run.roleId}:${run.macroId}`, run]))}
      macroStatuses={macroStatuses}
      macros={macros}
      roleStatuses={status ? [status] : []}
      roles={[role]}
      statusByRole={new Map(status ? [[role.id, status]] : [])}
      t={t}
      workspaces={workspace ? [workspace] : []}
      onCreateWorkspace={vi.fn()}
      onDiscardSavedGameWindows={vi.fn().mockResolvedValue(undefined)}
      onLaunchRole={onLaunchRole}
      onLaunchWorkspace={onLaunchWorkspace}
      onNavigateGames={vi.fn()}
      onNavigateGameWindows={vi.fn()}
      onNavigateMacros={vi.fn()}
      onNavigateRoles={vi.fn()}
      onNavigateWorkspaces={vi.fn()}
      onNewMacro={vi.fn()}
      onNewRole={vi.fn()}
      onRestoreSavedGameWindows={vi.fn().mockResolvedValue(undefined)}
      onStartMacro={vi.fn()}
      onStopAllMacros={onStopAllMacros}
      onStopMacro={vi.fn()}
    />
  );
}

function createRole(): Role {
  return {
    id: "role-1",
    gameId: "game-1",
    name: "Role One",
    launchUrl: "https://example.test/play",
    notes: "",
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z"
  };
}

function createMacro(roleId: string): Macro {
  return {
    id: "macro-1",
    enabled: true,
    name: "Macro One",
    roleIds: [roleId],
    shortcutSourceScope: { type: "all_execution_roles" },
    repeat: { type: "once" },
    steps: [{ id: "step-1", type: "key", code: "Digit1" }],
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z"
  };
}

function createWorkspace(roleId: string): LaunchWorkspace {
  return {
    id: "workspace-1",
    name: "Workspace One",
    template: "single",
    slots: [{ id: "slot-1", roleId, rect: { x: 0, y: 0, width: 1, height: 1 } }],
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z"
  };
}

function createWebWorkspace(): LaunchWorkspace {
  return {
    id: "workspace-web",
    name: "Web Workspace",
    template: "single",
    slots: [{
      id: "slot-web",
      web: { lastUrl: "https://example.test/watch" },
      rect: { x: 0, y: 0, width: 1, height: 1 }
    }],
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z"
  };
}

function createEmptyWorkspace(): LaunchWorkspace {
  return {
    id: "workspace-empty",
    name: "Empty Workspace",
    template: "single",
    slots: [{ id: "slot-empty", rect: { x: 0, y: 0, width: 1, height: 1 } }],
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z"
  };
}

function createRuntime(tabs: EmbeddedRuntimeState["tabs"] = []): EmbeddedRuntimeState {
  return {
    revision: 1,
    capturedAt: "2026-08-01T00:00:00.000Z",
    tabs,
    windows: []
  };
}

function createRuntimeTab({
  roleIds = [],
  sourceId,
  type
}: Pick<EmbeddedRuntimeState["tabs"][number], "sourceId" | "type"> & {
  roleIds?: EmbeddedRuntimeState["tabs"][number]["roleIds"];
}): EmbeddedRuntimeState["tabs"][number] {
  return {
    id: `tab-${sourceId}`,
    type,
    sourceId,
    name: sourceId,
    windowId: "window-1",
    roleIds,
    slots: [],
    hidden: false,
    active: true,
    audible: false,
    audioMuted: false
  };
}
