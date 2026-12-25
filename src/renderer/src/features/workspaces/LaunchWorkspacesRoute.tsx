import {
  LayoutDashboard,
  Loader2,
  AppWindow,
  Globe2,
  Plus,
  Search
} from "lucide-react";
import {
  type CSSProperties,
  type JSX,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type RefCallback,
  useMemo,
  useRef
} from "react";

import { Button } from "../../components/ui/button";
import { Card, CardTitle } from "../../components/ui/card";
import {
  ContextMenu,
  ContextMenuTrigger
} from "../../components/ui/context-menu";
import { PageFrame, PageHeader } from "../../components/ui/patterns";
import { EmptyState } from "../../components/EmptyState";
import { CreateItemCard } from "../../components/CreateListItem";
import {
  SelectionActionBar,
  SelectionCardOverlay,
  SelectionMarquee
} from "../../components/ListSelection";
import { SearchField } from "../../components/SearchField";
import { moveItemById } from "../../app/reorderItems";
import {
  formatWorkspaceContentSummary,
  projectWorkspaceContent
} from "../../app/workspaceContent";
import type { Translator } from "../../i18n";
import { cn } from "../../lib/utils";
import type {
  Game,
  EmbeddedRuntimeState,
  GameWindow,
  LaunchWorkspace,
  LaunchWorkspaceSlot,
  Role,
  RuntimeLaunchDestination
} from "../../../../shared/types";
import {
  createWorkspaceSlotBackground,
  getWorkspaceSlotCoverUrl,
  rectToPreviewStyle,
  workspaceWebLastLocation
} from "./workspaceLayoutUtils";
import { workspaceTemplateLabelKeys } from "./workspaceConstants";
import { useListSelection } from "../../hooks/useListSelection";
import { getPointerDragTargetId, usePointerDrag } from "../../hooks/usePointerDrag";
import { WorkspaceActionMenu, WorkspaceContextMenuContent } from "./WorkspaceActionMenu";
import { automaticRuntimeLaunchTitle } from "../game-windows/runtimeLaunchDestinationModel";

interface LaunchWorkspacesViewProps {
  busyWorkspaceIds: ReadonlySet<string>;
  games: Game[];
  gameWindows: GameWindow[];
  isReordering: boolean;
  query: string;
  roles: Role[];
  runtime: EmbeddedRuntimeState;
  scrollPositionRef: MutableRefObject<number>;
  t: Translator;
  workspaces: LaunchWorkspace[];
  onCopyWorkspace: (workspace: LaunchWorkspace) => void;
  onCreateWorkspace: () => void;
  onDeleteWorkspace: (workspace: LaunchWorkspace) => void;
  onDeleteWorkspaces: (workspaces: LaunchWorkspace[]) => Promise<boolean>;
  onEditWorkspace: (workspace: LaunchWorkspace) => void;
  onLaunchWorkspace: (
    workspace: LaunchWorkspace,
    destination?: RuntimeLaunchDestination
  ) => void;
  onQueryChange: (query: string) => void;
  onReorderWorkspaces: (orderedIds: string[]) => void;
}

function LaunchWorkspacesView({
  busyWorkspaceIds,
  games,
  gameWindows,
  isReordering,
  query,
  roles,
  runtime,
  scrollPositionRef,
  t,
  workspaces,
  onCopyWorkspace,
  onCreateWorkspace,
  onDeleteWorkspace,
  onDeleteWorkspaces,
  onEditWorkspace,
  onLaunchWorkspace,
  onQueryChange,
  onReorderWorkspaces
}: LaunchWorkspacesViewProps): JSX.Element {
  const roleById = useMemo(() => new Map(roles.map((role) => [role.id, role])), [roles]);
  const gameNameById = useMemo(() => new Map(games.map((game) => [game.id, game.name])), [games]);
  const openWorkspaceIds = useMemo(
    () => new Set(runtime.tabs.filter((tab) => tab.type === "workspace").map((tab) => tab.sourceId)),
    [runtime.tabs]
  );
  const pageRef = useRef<HTMLElement | null>(null);
  const filteredWorkspaces = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    if (!normalizedQuery) {
      return workspaces;
    }

    return workspaces.filter((workspace) => {
      const content = projectWorkspaceContent(workspace.slots, roleById);

      return [workspace.name, t(workspaceTemplateLabelKeys[workspace.template]), ...content.names]
        .join(" ")
        .toLowerCase()
        .includes(normalizedQuery);
    });
  }, [query, roleById, t, workspaces]);
  const selection = useListSelection({
    orderedIds: filteredWorkspaces.map((workspace) => workspace.id),
    scrollContainerRef: pageRef
  });
  const canReorder = query.trim() === "" && !isReordering && !selection.hasSelection && workspaces.length > 1;
  const workspaceDrag = usePointerDrag<string>({
    disabled: !canReorder,
    getScrollContainer: () => pageRef.current,
    getTargetId: (clientX, clientY) =>
      getPointerDragTargetId(clientX, clientY, "data-workspace-reorder-id"),
    onDrop: (sourceWorkspaceId, targetWorkspaceId) => {
      if (sourceWorkspaceId === targetWorkspaceId) {
        return;
      }
      const nextWorkspaces = moveItemById(workspaces, sourceWorkspaceId, targetWorkspaceId);
      onReorderWorkspaces(nextWorkspaces.map((workspace) => workspace.id));
    }
  });

  async function handleDeleteSelected(): Promise<void> {
    const selectedWorkspaces = filteredWorkspaces.filter((workspace) => selection.selectedIds.has(workspace.id));
    const completed = await onDeleteWorkspaces(selectedWorkspaces);
    if (completed) {
      selection.clearSelection();
    }
  }

  if (workspaces.length === 0) {
    return (
      <PageFrame containerRef={pageRef} contentClassName="grid min-h-full place-items-center" scrollPositionRef={scrollPositionRef}>
        <EmptyState
          className="min-h-0"
          icon={LayoutDashboard}
          title={t("workspaces.empty.title")}
          description={t("workspaces.empty.description")}
          actionLabel={t("workspaces.empty.action")}
          onAction={onCreateWorkspace}
        />
      </PageFrame>
    );
  }

  return (
    <PageFrame containerRef={pageRef} scrollPositionRef={scrollPositionRef} {...selection.collectionProps}>
      <PageHeader
        title={t("workspaces.title")}
        description={t("workspaces.description")}
        actions={
          <>
            <SearchField
              className="page-header-control page-header-search"
              placeholder={t("workspaces.searchPlaceholder")}
              value={query}
              onChange={onQueryChange}
            />
            <Button
              className="page-header-control gap-1.5 px-2.5"
              type="button"
              variant="outline"
              onClick={onCreateWorkspace}
            >
              <Plus size={14} />
              {t("workspaces.newWorkspace")}
            </Button>
          </>
        }
      />

      {selection.hasSelection ? (
        <SelectionActionBar
          isBusy={[...selection.selectedIds].some((id) => busyWorkspaceIds.has(id))}
          selectedCount={selection.selectedIds.size}
          t={t}
          totalCount={filteredWorkspaces.length}
          onClear={selection.clearSelection}
          onDelete={() => void handleDeleteSelected()}
          onSelectAll={selection.selectAll}
        />
      ) : null}

      {filteredWorkspaces.length === 0 ? (
        <EmptyState
          icon={Search}
          title={t("workspaces.noMatches.title")}
          description={t("workspaces.noMatches.description")}
          actionLabel={t("workspaces.noMatches.action")}
          onAction={() => onQueryChange("")}
        />
      ) : (
        <div className="collection-grid collection-grid-workspaces auto-rows-fr gap-3.5">
          {filteredWorkspaces.map((workspace) => (
            <WorkspaceCard
              key={workspace.id}
              busyWorkspaceIds={busyWorkspaceIds}
              canReorder={canReorder}
              isDragging={workspaceDrag.activePayload === workspace.id}
              isDropTarget={workspaceDrag.targetId === workspace.id && workspaceDrag.activePayload !== workspace.id}
              isSelected={selection.isSelected(workspace.id)}
              gameNameById={gameNameById}
              gameWindows={gameWindows}
              roleById={roleById}
              runtime={runtime}
              isRunning={openWorkspaceIds.has(workspace.id)}
              t={t}
              workspace={workspace}
              selectionRef={selection.registerItem(workspace.id)}
              onCopy={() => onCopyWorkspace(workspace)}
              onDelete={() => onDeleteWorkspace(workspace)}
              onEdit={() => onEditWorkspace(workspace)}
              onLaunch={(destination) => {
                if (destination) {
                  onLaunchWorkspace(workspace, destination);
                } else {
                  onLaunchWorkspace(workspace);
                }
              }}
              onReorderPointerDown={(event) => workspaceDrag.start(event, workspace.id)}
              onSelectionClick={(event) => selection.handleItemClick(event, workspace.id)}
            />
          ))}
          <CreateItemCard label={t("workspaces.newWorkspace")} onClick={onCreateWorkspace} />
        </div>
      )}
      <SelectionMarquee container={pageRef.current} rect={selection.selectionRect} />
    </PageFrame>
  );
}

interface WorkspaceCardProps {
  busyWorkspaceIds: ReadonlySet<string>;
  gameNameById: Map<string, string>;
  gameWindows: GameWindow[];
  canReorder: boolean;
  isDragging: boolean;
  isDropTarget: boolean;
  isSelected: boolean;
  onCopy: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onReorderPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onLaunch: (destination?: RuntimeLaunchDestination) => void;
  onSelectionClick: (event: ReactMouseEvent<HTMLElement>) => void;
  roleById: Map<string, Role>;
  runtime: EmbeddedRuntimeState;
  isRunning: boolean;
  t: Translator;
  selectionRef: RefCallback<HTMLElement>;
  workspace: LaunchWorkspace;
}

function WorkspaceCard({
  busyWorkspaceIds,
  gameNameById,
  gameWindows,
  canReorder,
  isDragging,
  isDropTarget,
  isSelected,
  onCopy,
  onDelete,
  onEdit,
  onReorderPointerDown,
  onLaunch,
  onSelectionClick,
  roleById,
  runtime,
  isRunning,
  t,
  selectionRef,
  workspace
}: WorkspaceCardProps): JSX.Element {
  const content = projectWorkspaceContent(workspace.slots, roleById);
  const isBusy = busyWorkspaceIds.has(workspace.id);
  const isLaunchDisabled = isBusy || !content.hasContent;
  const primaryActionLabel = automaticRuntimeLaunchTitle(
    gameWindows,
    runtime,
    { id: workspace.id, type: "workspace" },
    t
  );

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={isDragging}>
        <Card
          ref={selectionRef}
          className={cn(
            "group relative overflow-visible glass-panel-strong transition-[box-shadow,opacity] duration-150",
            isDragging && "opacity-45",
            isDropTarget && "ring-2 ring-activity/70 ring-offset-2 ring-offset-background"
          )}
          data-selection-id={workspace.id}
          data-workspace-reorder-id={workspace.id}
          onClickCapture={onSelectionClick}
        >
      <SelectionCardOverlay isSelected={isSelected} />
      <div className="relative overflow-hidden rounded-t-lg">
        <WorkspaceLayoutPreview
          className="aspect-[4/3] p-1.5"
          gameNameById={gameNameById}
          roleById={roleById}
          slots={workspace.slots}
          t={t}
        />

        <div className="pointer-events-none absolute inset-0 z-[var(--layer-selection)] grid place-items-center">
          <Button
            aria-label={t("workspaces.launch")}
            className={cn(
              "pointer-events-auto size-16 rounded-full p-0 text-on-media shadow-lg",
              "transition-[opacity,transform,background-color] duration-150 hover:text-on-media",
              isRunning
                ? "opacity-100"
                : "opacity-0 group-hover:scale-105 group-hover:opacity-100 group-focus-within:scale-105 group-focus-within:opacity-100"
            )}
            disabled={isLaunchDisabled}
            title={primaryActionLabel}
            type="button"
            variant="media"
            onClick={() => onLaunch()}
          >
            {isBusy ? (
              <Loader2 className="spin" size={30} />
            ) : (
              <AppWindow size={34} />
            )}
          </Button>
        </div>
      </div>

      <div className="pointer-events-none absolute right-3 top-3 z-[var(--layer-selection)] opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
        <WorkspaceActionMenu
          canReorder={canReorder}
          gameWindows={gameWindows}
          isDragging={isDragging}
          isBusy={isBusy}
          isLaunchDisabled={isLaunchDisabled}
          runtime={runtime}
          sourceId={workspace.id}
          t={t}
          onCopy={onCopy}
          onDelete={onDelete}
          onEdit={onEdit}
          onLaunchDestination={onLaunch}
          onReorderPointerDown={onReorderPointerDown}
        />
      </div>

      <div className="glass-divider border-t p-3.5">
        <CardTitle className="min-w-0 truncate">{workspace.name}</CardTitle>
        <span className="mt-0.5 block truncate text-caption font-medium text-muted-foreground">
          {formatWorkspaceContentSummary(content, t)}
        </span>
      </div>
        </Card>
      </ContextMenuTrigger>
      <WorkspaceContextMenuContent
        gameWindows={gameWindows}
        isBusy={isBusy}
        isLaunchDisabled={isLaunchDisabled}
        runtime={runtime}
        sourceId={workspace.id}
        t={t}
        onCopy={onCopy}
        onDelete={onDelete}
        onEdit={onEdit}
        onLaunchDestination={onLaunch}
      />
    </ContextMenu>
  );
}

interface WorkspaceLayoutPreviewProps {
  className?: string;
  gameNameById: Map<string, string>;
  roleById: Map<string, Role>;
  slots: LaunchWorkspaceSlot[];
  t: Translator;
}

function WorkspaceLayoutPreview({
  className,
  gameNameById,
  roleById,
  slots,
  t
}: WorkspaceLayoutPreviewProps): JSX.Element {
  return (
    <div className={cn("bg-background/30", className)}>
      <div className="relative h-full">
        {slots.map((slot, index) => {
          const role = slot.roleId ? roleById.get(slot.roleId) : undefined;
          return (
            <div key={slot.id} className="absolute p-0.5" style={rectToPreviewStyle(slot.rect)}>
              <WorkspaceLayoutPreviewSlot
                index={index}
                launchGameName={role ? gameNameById.get(role.gameId) : undefined}
                role={role}
                web={slot.web}
                t={t}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface WorkspaceLayoutPreviewSlotProps {
  index: number;
  launchGameName?: string;
  role: Role | undefined;
  web?: LaunchWorkspaceSlot["web"];
  t: Translator;
}

function WorkspaceLayoutPreviewSlot({
  index,
  launchGameName,
  role,
  web,
  t
}: WorkspaceLayoutPreviewSlotProps): JSX.Element {
  const resolvedLaunchGameName = launchGameName ?? role?.launchUrl ?? "";
  const backgroundStyle = createWorkspaceSlotBackground(role);
  const style = {
    "--workspace-slot-caption-bottom-left-radius": "0px",
    "--workspace-slot-caption-bottom-right-radius": "0px",
    ...(backgroundStyle?.backgroundColor
      ? { backgroundColor: backgroundStyle.backgroundColor }
      : {})
  } as CSSProperties & Record<"--workspace-slot-caption-bottom-left-radius" | "--workspace-slot-caption-bottom-right-radius", string>;

  return (
    <div
      className={cn(
        "relative isolate h-full min-h-0 w-full min-w-0 overflow-hidden [contain:paint]",
        role || web ? "shadow-sm ring-1 ring-inset ring-border/60" : "border border-dashed border-muted-foreground/35 bg-muted/30"
      )}
      data-workspace-preview-web-url={web?.lastUrl ?? ""}
      style={style}
    >
      {role ? (
        <img
          alt=""
          aria-hidden="true"
          className="absolute inset-0 size-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
          decoding="async"
          draggable={false}
          loading="lazy"
          src={getWorkspaceSlotCoverUrl(role)}
        />
      ) : null}
      <div className="workspace-slot-caption workspace-slot-caption--compact">
        <p className="workspace-slot-caption-title gap-1.5 text-caption font-semibold">
          {role ? (
            <span className="workspace-role-chip-text">
              <span className="min-w-0 truncate">{role.name}</span>
              <span className="workspace-role-game-label min-w-0 truncate">{resolvedLaunchGameName}</span>
            </span>
          ) : web ? (
            <span className="workspace-role-chip-text">
              <span className="flex min-w-0 items-center gap-1.5 truncate">
                <Globe2 className="size-3.5 shrink-0" aria-hidden="true" />
                {t("workspaces.rionPortal")}
              </span>
              <span className="workspace-role-game-label min-w-0 truncate">{workspaceWebLastLocation(web, t)}</span>
            </span>
          ) : (
            t("workspaces.emptySlot")
          )}
        </p>
      </div>
      {!role && !web ? (
        <div className="absolute left-2 top-2 bg-background/55 px-1.5 py-0.5 text-micro font-semibold text-muted-foreground">
          {index + 1}
        </div>
      ) : null}
    </div>
  );
}

export default LaunchWorkspacesView;
