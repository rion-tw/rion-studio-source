import type { LucideIcon } from "lucide-react";
import type { ComponentType, JSX, ReactNode } from "react";

import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from "../../components/ui/context-menu";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/utils";

/**
 * What the "more" menu and the right-click menu of one card or row have in
 * common, so both render the same item list.
 */
export interface MenuParts {
  Item: ComponentType<{ children?: ReactNode; className?: string; disabled?: boolean; onSelect?: () => void }>;
  Label: ComponentType<{ children?: ReactNode }>;
  RadioGroup: ComponentType<{ children?: ReactNode; onValueChange?: (value: string) => void; value?: string }>;
  RadioItem: ComponentType<{ children?: ReactNode; value: string }>;
  Separator: ComponentType;
  Sub: ComponentType<{ children?: ReactNode }>;
  SubContent: ComponentType<{ children?: ReactNode; className?: string }>;
  SubTrigger: ComponentType<{ children?: ReactNode; disabled?: boolean }>;
}

export const dropdownMenuParts: MenuParts = {
  Item: DropdownMenuItem,
  Label: DropdownMenuLabel,
  RadioGroup: DropdownMenuRadioGroup,
  RadioItem: DropdownMenuRadioItem,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubContent: DropdownMenuSubContent,
  SubTrigger: DropdownMenuSubTrigger
};

export const contextMenuParts: MenuParts = {
  Item: ContextMenuItem,
  Label: ContextMenuLabel,
  RadioGroup: ContextMenuRadioGroup,
  RadioItem: ContextMenuRadioItem,
  Separator: ContextMenuSeparator,
  Sub: ContextMenuSub,
  SubContent: ContextMenuSubContent,
  SubTrigger: ContextMenuSubTrigger
};

export interface MenuAction {
  Icon?: LucideIcon;
  id: string;
  isDestructive?: boolean;
  isDisabled?: boolean;
  isLoading?: boolean;
  label: string;
  onSelect?: () => void;
}

export function MenuActionItems({ actions, parts }: { actions: MenuAction[]; parts: MenuParts }): JSX.Element {
  return (
    <>
      {actions.map(({ Icon, id, isDestructive, isDisabled, isLoading, label, onSelect }) => (
        <parts.Item
          key={id}
          className={cn("gap-1.5", isDestructive && "text-destructive")}
          disabled={isDisabled}
          onSelect={onSelect}
        >
          {Icon ? <Icon className={isLoading ? "spin" : undefined} size={14} /> : null}
          <span>{label}</span>
        </parts.Item>
      ))}
    </>
  );
}
