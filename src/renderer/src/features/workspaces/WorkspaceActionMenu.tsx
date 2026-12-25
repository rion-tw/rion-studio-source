import { Copy, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { type JSX, type PointerEvent as ReactPointerEvent, useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { ContextMenuContent } from "../../components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from "../../components/ui/dropdown-menu";
import type { Translator } from "../../i18n";
import { cn } from "../../lib/utils";
import type {
  EmbeddedRuntimeState,
  GameWindow,
  RuntimeLaunchDestination
} from "../../../../shared/types";
import { contextMenuParts, dropdownMenuParts, MenuActionItems, type MenuParts } from "../game-windows/menuParts";
import { RuntimeLaunchDestinationSubmenu } from "../game-windows/runtimeLaunchDestination";

interface WorkspaceMenuItemsProps {
  gameWindows: GameWindow[];
  isBusy: boolean;
  isLaunchDisabled: boolean;
  onCopy: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onLaunchDestination: (destination?: RuntimeLaunchDestination) => void;
  runtime: EmbeddedRuntimeState;
  sourceId: string;
  t: Translator;
}

export function WorkspaceActionMenu({
  canReorder,
  isDragging,
  onReorderPointerDown,
  ...items
}: WorkspaceMenuItemsProps & {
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
            "h-7 w-7 touch-none",
            canReorder && "cursor-grab active:cursor-grabbing",
            isDragging && "cursor-grabbing"
          )}
          type="button"
          variant="secondary"
          size="icon"
          title={t(canReorder ? "workspaces.actionsAndReorder" : "workspaces.actions")}
          aria-label={t(canReorder ? "workspaces.actionsAndReorder" : "workspaces.actions")}
          onPointerDown={canReorder ? onReorderPointerDown : undefined}
        >
          <MoreHorizontal size={14} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <WorkspaceMenuItems {...items} parts={dropdownMenuParts} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function WorkspaceContextMenuContent(props: WorkspaceMenuItemsProps): JSX.Element {
  return (
    <ContextMenuContent>
      <WorkspaceMenuItems {...props} parts={contextMenuParts} />
    </ContextMenuContent>
  );
}

function WorkspaceMenuItems({
  gameWindows,
  isBusy,
  isLaunchDisabled,
  onCopy,
  onDelete,
  onEdit,
  onLaunchDestination,
  parts,
  runtime,
  sourceId,
  t
}: WorkspaceMenuItemsProps & { parts: MenuParts }): JSX.Element {
  return (
    <>
      <MenuActionItems
        parts={parts}
        actions={[
          { Icon: Pencil, id: "edit", label: t("workspaces.edit"), onSelect: onEdit },
          { Icon: Copy, id: "copy", isDisabled: isBusy, label: t("workspaces.copy"), onSelect: onCopy }
        ]}
      />
      <RuntimeLaunchDestinationSubmenu
        disabled={isLaunchDisabled}
        gameWindows={gameWindows}
        parts={parts}
        runtime={runtime}
        source={{ id: sourceId, type: "workspace" }}
        t={t}
        onSelect={onLaunchDestination}
      />
      <parts.Separator />
      <MenuActionItems
        parts={parts}
        actions={[
          { Icon: Trash2, id: "delete", isDestructive: true, isDisabled: isBusy, label: t("workspaces.delete"), onSelect: onDelete }
        ]}
      />
    </>
  );
}
