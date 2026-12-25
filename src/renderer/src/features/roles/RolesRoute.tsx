import {
  Copy,
  Eraser,
  Globe2,
  Loader2,
  MoreHorizontal,
  AppWindow,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Square,
  StickyNote,
  Trash2,
  Upload
} from "lucide-react";
import {
  lazy,
  Suspense,
  type JSX,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type RefCallback,
  useEffect,
  useRef,
  useState
} from "react";

import { Button } from "../../components/ui/button";
import { Card, CardTitle } from "../../components/ui/card";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger
} from "../../components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from "../../components/ui/dropdown-menu";
import { PageFrame, PageHeader, SegmentedControl } from "../../components/ui/patterns";
import { EmptyState } from "../../components/EmptyState";
import { CreateItemCard } from "../../components/CreateListItem";
import {
  SelectionActionBar,
  SelectionCardOverlay,
  SelectionMarquee
} from "../../components/ListSelection";
import { SearchField } from "../../components/SearchField";
import { TagFilter } from "../../components/TagField";
import { getGameIconUrl } from "../../app/gamePresentation";
import { moveItemById } from "../../app/reorderItems";
import { DEFAULT_ROLE_COVER_COLOR, roleCoverPlaceholderUrl } from "../../app/roleCoverPlaceholder";
import type { TranslationKey, Translator } from "../../i18n";
import { cn } from "../../lib/utils";
import type {
  EmbeddedRuntimeState,
  Game,
  GameWindow,
  Role,
  RoleStatus,
  RuntimeLaunchDestination
} from "../../../../shared/types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import type { AppStats, SidebarFilter } from "../../app/types";
import { createRoleCardStyle } from "./roleCardStyle";
import { useListSelection } from "../../hooks/useListSelection";
import { getPointerDragTargetId, usePointerDrag } from "../../hooks/usePointerDrag";
import { contextMenuParts, dropdownMenuParts, MenuActionItems, type MenuParts } from "../game-windows/menuParts";
import { RuntimeLaunchDestinationSubmenu } from "../game-windows/runtimeLaunchDestination";
import { automaticRuntimeLaunchTitle } from "../game-windows/runtimeLaunchDestinationModel";

const filterLabelKeys: Record<SidebarFilter, TranslationKey> = {
  all: "roles.filter.all",
  running: "roles.filter.running",
  stopped: "roles.filter.stopped",
};

const filterOrder: SidebarFilter[] = ["all", "running", "stopped"];

const LazyChromeProfileImportFlow = lazy(() =>
  import("../settings/ChromeProfileImportFlow").then(({ ChromeProfileImportFlow }) => ({
    default: ChromeProfileImportFlow
  }))
);

interface RolesViewProps {
  activeFilter: SidebarFilter;
  busyRoleIds: ReadonlySet<string>;
  filteredRoles: Role[];
  games: Game[];
  gameWindows: GameWindow[];
  isReordering: boolean;
  roleStats: AppStats;
  roles: Role[];
  runtime: EmbeddedRuntimeState;
  scrollPositionRef: MutableRefObject<number>;
  query: string;
  statusByRole: Map<string, RoleStatus>;
  t: Translator;
  onError: (error: unknown) => void;
  onClearQuery: () => void;
  onRecoverSession?: (role: Role) => void;
  onClearBrowserData: (role: Role) => void;
  onCopy: (role: Role) => void;
  onDelete: (role: Role) => void;
  onDeleteMany: (roles: Role[]) => Promise<boolean>;
  onEdit: (role: Role) => void;
  onFilterChange: (filter: SidebarFilter) => void;
  onLaunch: (roleId: string, destination?: RuntimeLaunchDestination) => void;
  onLaunchMany?: (roles: Role[]) => Promise<void>;
  onRestart?: (roleId: string) => void;
  onStopMany?: (roles: Role[]) => Promise<void>;
  onTagFilterChange?: (tag: string) => void;
  tagFilter?: string;
  onNewRole: () => void;
  onQueryChange: (query: string) => void;
  onReorder: (orderedIds: string[]) => void;
}

function RolesView({
  activeFilter,
  busyRoleIds,
  filteredRoles,
  games,
  gameWindows,
  isReordering,
  roleStats,
  roles,
  runtime,
  scrollPositionRef,
  query,
  statusByRole,
  t,
  onClearQuery,
  onRecoverSession,
  onClearBrowserData,
  onCopy,
  onDelete,
  onDeleteMany,
  onEdit,
  onError,
  onFilterChange,
  onLaunch,
  onLaunchMany,
  onRestart,
  onStopMany,
  onTagFilterChange,
  tagFilter = "",
  onNewRole,
  onQueryChange,
  onReorder
}: RolesViewProps): JSX.Element {
  const [gameFilterId, setGameFilterId] = useState("all");
  // Deleting the filtered game must not leave a blank filter showing "No matches".
  useEffect(() => {
    if (gameFilterId !== "all" && !games.some((game) => game.id === gameFilterId)) setGameFilterId("all");
  }, [gameFilterId, games]);
  const [chromeImportOpen, setChromeImportOpen] = useState(false);
  const pageRef = useRef<HTMLElement | null>(null);
  const visibleRoles = gameFilterId === "all" ? filteredRoles : filteredRoles.filter((role) => role.gameId === gameFilterId);
  const selection = useListSelection({
    orderedIds: visibleRoles.map((role) => role.id),
    scrollContainerRef: pageRef
  });
  const gameById = new Map(games.map((game) => [game.id, game]));
  const canReorder = activeFilter === "all" && gameFilterId === "all" && tagFilter === "" && query.trim() === "" && !isReordering && !selection.hasSelection && roles.length > 1;
  const roleDrag = usePointerDrag<string>({
    disabled: !canReorder,
    getScrollContainer: () => pageRef.current,
    getTargetId: (clientX, clientY) =>
      getPointerDragTargetId(clientX, clientY, "data-role-reorder-id"),
    onDrop: (sourceRoleId, targetRoleId) => {
      if (sourceRoleId === targetRoleId) {
        return;
      }
      const nextRoles = moveItemById(roles, sourceRoleId, targetRoleId);
      onReorder(nextRoles.map((role) => role.id));
    }
  });
  const filterCounts: Record<SidebarFilter, number> = {
    all: roleStats.total,
    running: roleStats.running,
    stopped: roleStats.stopped,
  };

  async function handleDeleteSelected(): Promise<void> {
    const selectedRoles = visibleRoles.filter((role) => selection.selectedIds.has(role.id));
    const completed = await onDeleteMany(selectedRoles);
    if (completed) {
      selection.clearSelection();
    }
  }

  const selectedRoles = visibleRoles.filter((role) => selection.selectedIds.has(role.id));
  const launchableRoles = selectedRoles.filter((role) => !statusByRole.has(role.id));
  const stoppableRoles = selectedRoles.filter((role) => statusByRole.get(role.id)?.state === "running");
  const isSelectionBusy = [...selection.selectedIds].some((id) => busyRoleIds.has(id));

  const chromeImportFlow = chromeImportOpen ? (
    <Suspense fallback={null}>
      <LazyChromeProfileImportFlow
        games={games}
        onClose={() => setChromeImportOpen(false)}
        onError={onError}
        openOnMount
        roles={roles}
        showTrigger={false}
        t={t}
      />
    </Suspense>
  ) : null;

  if (roles.length === 0) {
    return (
      <PageFrame containerRef={pageRef} contentClassName="grid min-h-full place-items-center" scrollPositionRef={scrollPositionRef}>
        <EmptyState
          className="min-h-0"
          icon={Globe2}
          title={t("roles.empty.title")}
          description={t("roles.empty.description")}
          actionLabel={t("roles.empty.action")}
          onAction={onNewRole}
          onSecondaryAction={() => setChromeImportOpen(true)}
          secondaryActionLabel={t("roles.chromeImport")}
        />
        {chromeImportFlow}
      </PageFrame>
    );
  }

  return (
    <PageFrame containerRef={pageRef} scrollPositionRef={scrollPositionRef} {...selection.collectionProps}>
      <PageHeader
        title={t("roles.title")}
        description={t("roles.description")}
        actions={
          <>
            <SearchField
              className="page-header-control page-header-search"
              placeholder={t("roles.searchPlaceholder")}
              value={query}
              onChange={onQueryChange}
            />
            <Button
              className="page-header-control gap-1.5 px-2.5"
              type="button"
              variant="outline"
              onClick={onNewRole}
            >
              <Plus size={14} />
              {t("roles.newRole")}
            </Button>
            <Button
              className="page-header-control gap-1.5 px-2.5"
              type="button"
              variant="outline"
              onClick={() => setChromeImportOpen(true)}
            >
              <Upload size={14} />
              {t("roles.chromeImport")}
            </Button>
          </>
        }
      />

      {selection.hasSelection ? (
        <SelectionActionBar
          actions={onLaunchMany && onStopMany ? (
            <>
              <Button type="button" size="sm" variant="ghost" data-role-bulk="launch"
                disabled={isSelectionBusy || launchableRoles.length === 0} onClick={() => void onLaunchMany(launchableRoles)}>
                <AppWindow size={14} />
                {t("roles.bulk.launchCount").replace("{count}", String(launchableRoles.length))}
              </Button>
              <Button type="button" size="sm" variant="ghost" data-role-bulk="stop"
                disabled={isSelectionBusy || stoppableRoles.length === 0} onClick={() => void onStopMany(stoppableRoles)}>
                <Square size={12} fill="currentColor" />
                {t("roles.bulk.stopCount").replace("{count}", String(stoppableRoles.length))}
              </Button>
            </>
          ) : undefined}
          isBusy={isSelectionBusy}
          selectedCount={selection.selectedIds.size}
          t={t}
          totalCount={visibleRoles.length}
          onClear={selection.clearSelection}
          onDelete={() => void handleDeleteSelected()}
          onSelectAll={selection.selectAll}
        />
      ) : null}

      <div className="list-toolbar gap-2">
        <RoleFilterTabs
          activeFilter={activeFilter}
          counts={filterCounts}
          t={t}
          onFilterChange={onFilterChange}
        />
        <div className="flex min-w-0 flex-wrap items-center gap-2"><Select value={gameFilterId} onValueChange={setGameFilterId}><SelectTrigger className="w-44" aria-label={t("roleForm.game")}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t("roles.gameFilter.all")}</SelectItem>{games.map((game) => <SelectItem key={game.id} value={game.id}>{game.name}</SelectItem>)}</SelectContent></Select><p className="text-caption font-medium text-muted-foreground">
          {t("roles.visibleCount")
            .replace("{visible}", String(visibleRoles.length))
            .replace("{total}", String(roles.length))}
        </p></div>
      </div>
      {onTagFilterChange ? (
        <TagFilter items={roles} t={t} value={tagFilter} onChange={onTagFilterChange} />
      ) : null}

      {visibleRoles.length === 0 ? (
        <EmptyState
          icon={Search}
          title={t("roles.noMatches.title")}
          description={t("roles.noMatches.description")}
          actionLabel={t("roles.noMatches.action")}
          onAction={() => {
            // The empty result can come from the status or game filter alone.
            onClearQuery();
            onFilterChange("all");
            setGameFilterId("all");
            onTagFilterChange?.("");
          }}
        />
      ) : (
        <div className="collection-grid collection-grid-roles auto-rows-fr gap-4">
          {visibleRoles.map((role) => {
            const status = statusByRole.get(role.id);
            const isBusy =
              busyRoleIds.has(role.id) ||
              status?.state === "launching" ||
              status?.state === "stopping";

            return (
              <RoleCard
                key={role.id}
                game={gameById.get(role.gameId)}
                gameWindows={gameWindows}
                role={role}
                runtime={runtime}
                status={status}
                canReorder={canReorder}
                isDragging={roleDrag.activePayload === role.id}
                isDropTarget={roleDrag.targetId === role.id && roleDrag.activePayload !== role.id}
                isBusy={isBusy}
                isSelected={selection.isSelected(role.id)}
                selectionRef={selection.registerItem(role.id)}
                t={t}
                onCopy={() => onCopy(role)}
                onRecoverSession={() => onRecoverSession?.(role)}
                onClearBrowserData={() => onClearBrowserData(role)}
                onDelete={() => onDelete(role)}
                onEdit={() => onEdit(role)}
                onLaunch={(destination) => {
                  if (destination) {
                    onLaunch(role.id, destination);
                  } else {
                    onLaunch(role.id);
                  }
                }}
                onRestart={onRestart && status?.state === "running" ? () => onRestart(role.id) : undefined}
                onReorderPointerDown={(event) => roleDrag.start(event, role.id)}
                onSelectionClick={(event) => selection.handleItemClick(event, role.id)}
              />
            );
          })}
          <CreateItemCard className="aspect-[4/5]" label={t("roles.newRole")} onClick={onNewRole} />
        </div>
      )}
      <SelectionMarquee container={pageRef.current} rect={selection.selectionRect} />
      {chromeImportFlow}
    </PageFrame>
  );
}

interface RoleFilterTabsProps {
  activeFilter: SidebarFilter;
  counts: Record<SidebarFilter, number>;
  t: Translator;
  onFilterChange: (filter: SidebarFilter) => void;
}

function RoleFilterTabs({ activeFilter, counts, t, onFilterChange }: RoleFilterTabsProps): JSX.Element {
  return (
    <SegmentedControl<SidebarFilter>
      className="w-full grid-cols-3 sm:w-[420px] sm:shrink-0"
      items={filterOrder.map((filter) => ({
        value: filter,
        label: t(filterLabelKeys[filter]),
        count: counts[filter]
      }))}
      value={activeFilter}
      onValueChange={onFilterChange}
    />
  );
}

interface RoleCardProps {
  game?: Game;
  gameWindows: GameWindow[];
  canReorder: boolean;
  isBusy: boolean;
  isDragging: boolean;
  isDropTarget: boolean;
  isSelected: boolean;
  onCopy: () => void;
  onRecoverSession?: () => void;
  onClearBrowserData: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onRestart?: () => void;
  onReorderPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onLaunch: (destination?: RuntimeLaunchDestination) => void;
  onSelectionClick: (event: ReactMouseEvent<HTMLElement>) => void;
  role: Role;
  runtime: EmbeddedRuntimeState;
  status?: RoleStatus;
  selectionRef: RefCallback<HTMLElement>;
  t: Translator;
}

function RoleCard({
  game,
  gameWindows,
  canReorder,
  isBusy,
  isDragging,
  isDropTarget,
  isSelected,
  onCopy,
  onRecoverSession,
  onClearBrowserData,
  onDelete,
  onEdit,
  onRestart,
  onReorderPointerDown,
  onLaunch,
  onSelectionClick,
  role,
  runtime,
  status,
  selectionRef,
  t
}: RoleCardProps): JSX.Element {
  const isActive = Boolean(status);
  const coverImageUrl = role.coverImageDataUrl ?? roleCoverPlaceholderUrl;
  const menuItems: RoleMenuItemsProps = {
    gameWindows,
    isBusy,
    onCopy,
    onRecoverSession,
    onClearBrowserData,
    onDelete,
    onEdit,
    onLaunchDestination: onLaunch,
    onRestart,
    runtime,
    source: { id: role.id, type: "role" },
    t
  };
  const primaryActionLabel = automaticRuntimeLaunchTitle(
    gameWindows,
    runtime,
    { id: role.id, type: "role" },
    t
  );
  const cardStyle = createRoleCardStyle({
    color: role.coverImageDominantColor ?? DEFAULT_ROLE_COVER_COLOR,
    hasCoverImage: true,
    isActive
  });
  const gameIconUrl = getGameIconUrl(game);

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={isDragging}>
        <Card
          ref={selectionRef}
          className={cn(
            "role-cover-card group relative aspect-[4/5] overflow-hidden transition-[box-shadow,opacity] duration-150 [contain:paint]",
            isDragging && "opacity-45",
            isDropTarget && "ring-2 ring-activity/70 ring-offset-2 ring-offset-background"
          )}
          data-selection-id={role.id}
          data-role-reorder-id={role.id}
          style={cardStyle}
          onClickCapture={onSelectionClick}
        >
      <img
        alt=""
        aria-hidden="true"
        className="absolute inset-0 size-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
        decoding="async"
        draggable={false}
        loading="lazy"
        src={coverImageUrl}
      />

      <SelectionCardOverlay isSelected={isSelected} />

      <div
        className="pointer-events-none absolute right-3 top-3 z-[var(--layer-tooltip)] opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
        data-role-action-layer
      >
        <RoleActionMenu
          {...menuItems}
          canReorder={canReorder}
          isDragging={isDragging}
          onReorderPointerDown={onReorderPointerDown}
        />
      </div>

      <div
        className="pointer-events-none absolute inset-0 z-[var(--layer-popover)] grid place-items-center"
        data-role-primary-action-layer
      >
        <Button
          className={cn(
            "pointer-events-auto size-16 rounded-full p-0 shadow-lg transition-[opacity,transform,background-color] duration-150",
            isActive
              ? "opacity-100"
              : "opacity-0 group-hover:scale-105 group-hover:opacity-100 group-focus-within:scale-105 group-focus-within:opacity-100",
            "text-on-media hover:text-on-media"
          )}
          type="button"
          variant="media"
          title={primaryActionLabel}
          aria-label={t("role.launch")}
          onClick={() => onLaunch()}
          disabled={isBusy}
        >
          {isBusy ? (
            <Loader2 className="spin" size={30} />
          ) : (
            <AppWindow size={34} />
          )}
        </Button>
      </div>

      <div className="relative z-[var(--layer-selection)] flex h-full flex-col justify-end p-3">
        <div className="relative isolate grid gap-2">
          <div className="role-cover-actions grid grid-cols-1 items-center gap-2 pt-1">
            <div className="flex min-w-0 items-center gap-3 pl-1">
              {gameIconUrl ? (
                <img
                  className="size-8 shrink-0 rounded-xs object-cover shadow-sm ring-1 ring-on-media/45"
                  src={gameIconUrl}
                  alt=""
                  aria-hidden="true"
                  decoding="async"
                  draggable={false}
                  loading="lazy"
                />
              ) : null}
              <div className="grid min-w-0 gap-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <CardTitle className="role-cover-title min-w-0 flex-1 truncate text-on-media">
                    {role.name}
                  </CardTitle>
                  {role.notes.trim() ? (
                    <span className="shrink-0 text-on-media-muted" role="img" aria-label={t("role.notes")} title={role.notes} data-role-notes>
                      <StickyNote aria-hidden="true" size={13} />
                    </span>
                  ) : null}
                </div>
                <p className="min-w-0 truncate text-micro font-medium text-on-media-muted">
                  {[game?.name ?? role.launchUrl, ...role.tags ?? []].join(" · ")}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
        </Card>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-44">
        <RoleMenuItems {...menuItems} parts={contextMenuParts} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

interface RoleMenuItemsProps {
  gameWindows: GameWindow[];
  isBusy: boolean;
  onCopy: () => void;
  onRecoverSession?: () => void;
  onClearBrowserData: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onLaunchDestination: (destination?: RuntimeLaunchDestination) => void;
  onRestart?: () => void;
  runtime: EmbeddedRuntimeState;
  source: { id: string; type: "role" };
  t: Translator;
}

function RoleActionMenu({
  canReorder,
  isDragging,
  onReorderPointerDown,
  ...items
}: RoleMenuItemsProps & {
  canReorder: boolean;
  isDragging: boolean;
  onReorderPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
}): JSX.Element {
  const { t } = items;
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (isDragging) {
      setIsOpen(false);
    }
  }, [isDragging]);

  return (
    <DropdownMenu open={isOpen} onOpenChange={setIsOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          className={cn(
            "role-cover-menu-control h-7 w-7 touch-none text-on-media hover:text-on-media",
            canReorder && "cursor-grab active:cursor-grabbing",
            isDragging && "cursor-grabbing"
          )}
          type="button"
          variant="ghost"
          size="icon"
          title={t(canReorder ? "role.actionsAndReorder" : "role.actions")}
          aria-label={t(canReorder ? "role.actionsAndReorder" : "role.actions")}
          onPointerDown={canReorder ? onReorderPointerDown : undefined}
        >
          <MoreHorizontal size={14} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <RoleMenuItems {...items} parts={dropdownMenuParts} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RoleMenuItems({
  gameWindows,
  isBusy,
  onCopy,
  onRecoverSession,
  onClearBrowserData,
  onDelete,
  onEdit,
  onLaunchDestination,
  onRestart,
  parts,
  runtime,
  source,
  t
}: RoleMenuItemsProps & { parts: MenuParts }): JSX.Element {
  return (
    <>
      <MenuActionItems
        parts={parts}
        actions={[
          { Icon: Pencil, id: "edit", label: t("role.edit"), onSelect: onEdit },
          { Icon: Copy, id: "copy", isDisabled: isBusy, label: t("role.copy"), onSelect: onCopy }
        ]}
      />
      <RuntimeLaunchDestinationSubmenu
        disabled={isBusy}
        gameWindows={gameWindows}
        parts={parts}
        runtime={runtime}
        source={source}
        t={t}
        onSelect={onLaunchDestination}
      />
      {onRestart ? (
        <MenuActionItems
          parts={parts}
          actions={[{ Icon: RotateCcw, id: "restart", isDisabled: isBusy, label: t("role.restart"), onSelect: onRestart }]}
        />
      ) : null}
      <parts.Separator />
      <MenuActionItems
        parts={parts}
        actions={[
          { id: "recover", isDisabled: isBusy, label: t("recovery.title"), onSelect: onRecoverSession },
          {
            Icon: Eraser,
            id: "clearSavedData",
            isDestructive: true,
            isDisabled: isBusy,
            label: t("role.clearSavedData"),
            onSelect: onClearBrowserData
          },
          { Icon: Trash2, id: "delete", isDestructive: true, isDisabled: isBusy, label: t("role.delete"), onSelect: onDelete }
        ]}
      />
    </>
  );
}

export default RolesView;
