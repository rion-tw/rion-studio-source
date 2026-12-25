import { Loader2, Trash2, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useLayoutEffect, useState, type JSX, type ReactNode } from "react";

import type { Translator } from "../i18n";
import type { SelectionRect } from "../hooks/useListSelection";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";
import { Surface } from "./ui/patterns";

export function SelectionCardOverlay({ isSelected }: { isSelected: boolean }): JSX.Element | null {
  if (!isSelected) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[var(--layer-selection)] rounded-[inherit] bg-activity/10 outline outline-1 outline-offset-[-1px] outline-activity/90"
      data-selection-overlay
    />
  );
}

interface SelectionActionBarProps {
  actions?: ReactNode;
  isBusy: boolean;
  onClear: () => void;
  onDelete: () => void;
  onSelectAll: () => void;
  selectedCount: number;
  t: Translator;
  totalCount: number;
}

export function SelectionActionBar({
  actions,
  isBusy,
  onClear,
  onDelete,
  onSelectAll,
  selectedCount,
  t,
  totalCount
}: SelectionActionBarProps): JSX.Element {
  const host = document.querySelector<HTMLElement>(".app-content");
  const toolbar = (
    <Surface
      aria-label={t("selection.count").replace("{count}", String(selectedCount))}
      className={cn(
        host ? "absolute" : "fixed",
        "bottom-5 left-1/2 z-[var(--layer-toast)] flex w-fit max-w-[calc(100%-1rem)] -translate-x-1/2 flex-nowrap items-center gap-1.5 overflow-x-auto px-2 py-1.5 shadow-lg"
      )}
      role="toolbar"
      variant="strong"
    >
      <span className="whitespace-nowrap px-1.5 text-xs font-semibold">
        {t("selection.count").replace("{count}", String(selectedCount))}
      </span>
      {selectedCount < totalCount ? (
        <Button type="button" size="sm" variant="ghost" disabled={isBusy} onClick={onSelectAll}>
          {t("selection.selectAllVisible")}
        </Button>
      ) : null}
      {actions}
      <Button type="button" size="sm" variant="destructive" disabled={isBusy} onClick={onDelete}>
        {isBusy ? <Loader2 className="spin" size={14} /> : <Trash2 size={14} />}
        {t("selection.deleteCount").replace("{count}", String(selectedCount))}
      </Button>
      <Button
        aria-label={t("selection.clear")}
        title={t("selection.clear")}
        type="button"
        size="icon"
        variant="ghost"
        disabled={isBusy}
        onClick={onClear}
      >
        <X size={14} />
      </Button>
    </Surface>
  );
  return createPortal(toolbar, host ?? document.body);
}

export function SelectionMarquee({
  container,
  rect
}: {
  container: HTMLElement | null;
  rect: SelectionRect | null;
}): JSX.Element | null {
  if (!container || !rect) {
    return null;
  }
  return createPortal(
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-[var(--layer-modal)] rounded-xs border border-activity/80 bg-activity/15 shadow-[0_0_0_1px_hsl(var(--background)/0.35)]"
      data-selection-marquee
      style={{ height: rect.height, left: rect.left, top: rect.top, width: rect.width }}
    />,
    container
  );
}

interface SelectionGroupOutlinesProps {
  container: HTMLElement | null;
  orderedIds: readonly string[];
  selectedIds: ReadonlySet<string>;
}

export function SelectionGroupOutlines({
  container,
  orderedIds,
  selectedIds
}: SelectionGroupOutlinesProps): JSX.Element | null {
  const [rects, setRects] = useState<SelectionRect[]>([]);

  useLayoutEffect(() => {
    if (!container || selectedIds.size === 0) {
      setRects((current) => current.length === 0 ? current : []);
      return;
    }

    const updateRects = (): void => {
      const itemElements = new Map(
        [...container.querySelectorAll<HTMLElement>("[data-selection-id]")]
          .flatMap((element) => {
            const id = element.dataset.selectionId;
            return id ? [[id, element] as const] : [];
          })
      );
      const nextRects: SelectionRect[] = [];
      let groupRect: SelectionRect | null = null;

      for (const id of orderedIds) {
        const item = itemElements.get(id);
        if (!item || !selectedIds.has(id)) {
          if (groupRect) {
            nextRects.push(groupRect);
            groupRect = null;
          }
          continue;
        }

        const itemRect = getContainerRect(item.getBoundingClientRect(), container);
        groupRect = groupRect ? unionRects(groupRect, itemRect) : itemRect;
      }

      if (groupRect) {
        nextRects.push(groupRect);
      }

      setRects((current) => areRectsEqual(current, nextRects) ? current : nextRects);
    };

    updateRects();
    container.addEventListener("scroll", updateRects, { passive: true });
    window.addEventListener("resize", updateRects);

    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateRects);
    resizeObserver?.observe(container);
    for (const item of container.querySelectorAll<HTMLElement>("[data-selection-id]")) {
      resizeObserver?.observe(item);
    }

    return () => {
      container.removeEventListener("scroll", updateRects);
      window.removeEventListener("resize", updateRects);
      resizeObserver?.disconnect();
    };
  }, [container, orderedIds, selectedIds]);

  if (!container || rects.length === 0) {
    return null;
  }

  return createPortal(
    rects.map((rect, index) => (
      <div
        key={`selection-group-outline-${index}`}
        aria-hidden="true"
        className="selection-group-outline pointer-events-none absolute z-[var(--layer-selection)] border border-activity/90 bg-transparent shadow-[0_0_0_1px_hsl(var(--background)/0.35)]"
        data-selection-group-outline
        style={{ height: rect.height, left: rect.left, top: rect.top, width: rect.width }}
      />
    )),
    container
  );
}

function getContainerRect(bounds: DOMRect, container: HTMLElement): SelectionRect {
  const containerBounds = container.getBoundingClientRect();
  return {
    height: bounds.height,
    left: bounds.left - containerBounds.left - container.clientLeft + container.scrollLeft,
    top: bounds.top - containerBounds.top - container.clientTop + container.scrollTop,
    width: bounds.width
  };
}

function unionRects(first: SelectionRect, second: SelectionRect): SelectionRect {
  const left = Math.min(first.left, second.left);
  const top = Math.min(first.top, second.top);
  const right = Math.max(first.left + first.width, second.left + second.width);
  const bottom = Math.max(first.top + first.height, second.top + second.height);
  return {
    height: bottom - top,
    left,
    top,
    width: right - left
  };
}

function areRectsEqual(first: SelectionRect[], second: SelectionRect[]): boolean {
  return first.length === second.length && first.every((rect, index) => {
    const other = second[index];
    return rect.height === other.height && rect.left === other.left && rect.top === other.top && rect.width === other.width;
  });
}
