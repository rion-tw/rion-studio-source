import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type RefCallback
} from "react";

// A selection drag must be deliberate. This keeps a small pointer wobble from
// turning a normal left click into a bulk-selection gesture.
const MARQUEE_ACTIVATION_DISTANCE_PX = 8;
const AUTO_SCROLL_EDGE_PX = 40;
const AUTO_SCROLL_MAX_PX = 18;

export interface SelectionRect {
  height: number;
  left: number;
  top: number;
  width: number;
}

interface MarqueeState {
  additive: boolean;
  baseSelection: Set<string>;
  currentX: number;
  currentY: number;
  hasStarted: boolean;
  needsSelectionUpdate: boolean;
  pointerId: number;
  startContentX: number;
  startContentY: number;
  startX: number;
  startY: number;
}

interface UseListSelectionOptions {
  orderedIds: string[];
  scrollContainerRef: MutableRefObject<HTMLElement | null>;
}

export function useListSelection({ orderedIds, scrollContainerRef }: UseListSelectionOptions) {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [selectionRect, setSelectionRect] = useState<SelectionRect | null>(null);
  const selectedIdsRef = useRef(new Set<string>());
  const orderedIdsRef = useRef(orderedIds);
  const itemElementsRef = useRef(new Map<string, HTMLElement>());
  const anchorIdRef = useRef<string | null>(null);
  const marqueeRef = useRef<MarqueeState | null>(null);
  const autoScrollFrameRef = useRef<number | null>(null);
  const suppressClickUntilRef = useRef(0);
  const cancelledPointerIdRef = useRef<number | null>(null);

  orderedIdsRef.current = orderedIds;

  const commitSelection = useCallback((next: Iterable<string>): void => {
    const nextSet = new Set(next);
    selectedIdsRef.current = nextSet;
    setSelectedIds(nextSet);
  }, []);

  const clearSelection = useCallback((): void => {
    anchorIdRef.current = null;
    commitSelection([]);
  }, [commitSelection]);

  const selectAll = useCallback((): void => {
    commitSelection(orderedIdsRef.current);
    anchorIdRef.current = orderedIdsRef.current.at(-1) ?? null;
  }, [commitSelection]);

  const selectIds = useCallback((ids: Iterable<string>): void => {
    const requestedIds = new Set(ids);
    const visibleIds = orderedIdsRef.current.filter((id) => requestedIds.has(id));
    commitSelection(visibleIds);
    anchorIdRef.current = visibleIds.at(-1) ?? null;
  }, [commitSelection]);

  useEffect(() => {
    const visibleIds = new Set(orderedIds);
    const nextSelected = [...selectedIdsRef.current].filter((id) => visibleIds.has(id));
    if (nextSelected.length !== selectedIdsRef.current.size) {
      commitSelection(nextSelected);
    }
    if (anchorIdRef.current && !visibleIds.has(anchorIdRef.current)) {
      anchorIdRef.current = null;
    }
  }, [commitSelection, orderedIds]);

  const registerItem = useCallback((id: string): RefCallback<HTMLElement> => {
    return (element) => {
      if (element) {
        itemElementsRef.current.set(id, element);
      } else {
        itemElementsRef.current.delete(id);
      }
    };
  }, []);

  const toggleSelection = useCallback((id: string): void => {
    const next = new Set(selectedIdsRef.current);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    anchorIdRef.current = id;
    commitSelection(next);
  }, [commitSelection]);

  const selectRange = useCallback((id: string, additive: boolean): void => {
    const ids = orderedIdsRef.current;
    const targetIndex = ids.indexOf(id);
    const anchorIndex = anchorIdRef.current ? ids.indexOf(anchorIdRef.current) : -1;
    if (targetIndex === -1 || anchorIndex === -1) {
      anchorIdRef.current = id;
      commitSelection(additive ? new Set([...selectedIdsRef.current, id]) : [id]);
      return;
    }

    const start = Math.min(anchorIndex, targetIndex);
    const end = Math.max(anchorIndex, targetIndex);
    const range = ids.slice(start, end + 1);
    commitSelection(additive ? new Set([...selectedIdsRef.current, ...range]) : range);
  }, [commitSelection]);

  const handleItemClick = useCallback((event: ReactMouseEvent<HTMLElement>, id: string): void => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-selection-control]")) {
      return;
    }

    const additive = event.metaKey || event.ctrlKey;
    if (event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      selectRange(id, additive);
      return;
    }
    if (additive) {
      event.preventDefault();
      event.stopPropagation();
      toggleSelection(id);
      return;
    }

    // A plain left click belongs to the item itself (for example, opening its
    // editor or launching it). Selection starts only through a modifier or a
    // deliberate marquee drag, so browsing a list cannot accidentally enter
    // bulk-selection mode.
    if (selectedIdsRef.current.size > 0) {
      clearSelection();
    }
  }, [clearSelection, selectRange, toggleSelection]);

  const updateMarqueeSelection = useCallback((state: MarqueeState): void => {
    state.needsSelectionUpdate = false;
    const scrollContainer = scrollContainerRef.current;
    if (!scrollContainer) {
      return;
    }

    const currentPoint = getContainerPoint(state.currentX, state.currentY, scrollContainer);
    const rect = createSelectionRect(state.startContentX, state.startContentY, currentPoint.x, currentPoint.y);
    setSelectionRect(rect);
    const hitIds = orderedIdsRef.current.filter((id) => {
      const bounds = itemElementsRef.current.get(id)?.getBoundingClientRect();
      return bounds ? rectanglesIntersect(rect, getContainerRect(bounds, scrollContainer)) : false;
    });
    commitSelection(state.additive ? new Set([...state.baseSelection, ...hitIds]) : hitIds);
  }, [commitSelection, scrollContainerRef]);

  const stopAutoScroll = useCallback((): void => {
    if (autoScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(autoScrollFrameRef.current);
      autoScrollFrameRef.current = null;
    }
  }, []);

  const finishMarquee = useCallback((cancelled: boolean): void => {
    const state = marqueeRef.current;
    if (!state) {
      return;
    }
    if (cancelled && state.hasStarted) {
      commitSelection(state.baseSelection);
      // The button can still be down; its release must not clear what was restored.
      cancelledPointerIdRef.current = state.pointerId;
    } else if (state.hasStarted) {
      if (state.needsSelectionUpdate) {
        updateMarqueeSelection(state);
      }
      const selectedInOrder = orderedIdsRef.current.filter((id) => selectedIdsRef.current.has(id));
      anchorIdRef.current = selectedInOrder.at(-1) ?? anchorIdRef.current;
      suppressClickUntilRef.current = Date.now() + 250;
    }
    marqueeRef.current = null;
    setSelectionRect(null);
    document.body.classList.remove("list-marquee-active");
    stopAutoScroll();
  }, [commitSelection, stopAutoScroll, updateMarqueeSelection]);

  const runAutoScroll = useCallback((): void => {
    stopAutoScroll();
    const tick = (): void => {
      const state = marqueeRef.current;
      const scrollContainer = scrollContainerRef.current;
      if (!state?.hasStarted || !scrollContainer) {
        autoScrollFrameRef.current = null;
        return;
      }

      const bounds = scrollContainer.getBoundingClientRect();
      const topDistance = state.currentY - bounds.top;
      const bottomDistance = bounds.bottom - state.currentY;
      let delta = 0;
      if (topDistance < AUTO_SCROLL_EDGE_PX) {
        delta = -AUTO_SCROLL_MAX_PX * (1 - Math.max(0, topDistance) / AUTO_SCROLL_EDGE_PX);
      } else if (bottomDistance < AUTO_SCROLL_EDGE_PX) {
        delta = AUTO_SCROLL_MAX_PX * (1 - Math.max(0, bottomDistance) / AUTO_SCROLL_EDGE_PX);
      }

      let didScroll = false;
      if (delta !== 0) {
        const previousScrollTop = scrollContainer.scrollTop;
        scrollContainer.scrollTop += delta;
        didScroll = scrollContainer.scrollTop !== previousScrollTop;
      }
      if (didScroll || state.needsSelectionUpdate) {
        updateMarqueeSelection(state);
      }
      autoScrollFrameRef.current = window.requestAnimationFrame(tick);
    };
    autoScrollFrameRef.current = window.requestAnimationFrame(tick);
  }, [scrollContainerRef, stopAutoScroll, updateMarqueeSelection]);

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLElement>): void => {
    cancelledPointerIdRef.current = null;
    if (
      event.button !== 0 ||
      event.isPrimary === false ||
      isOverlayTarget(event) ||
      isInteractiveTarget(event.target as HTMLElement)
    ) {
      return;
    }
    const marqueeTopInset = Number.parseFloat(event.currentTarget.dataset.selectionMarqueeInsetTop ?? "0");
    const containerTop = event.currentTarget.getBoundingClientRect().top;
    if (Number.isFinite(marqueeTopInset) && event.clientY < containerTop + marqueeTopInset) {
      return;
    }
    const scrollContainer = scrollContainerRef.current;
    const startPoint = scrollContainer
      ? getContainerPoint(event.clientX, event.clientY, scrollContainer)
      : { x: event.clientX, y: event.clientY };
    marqueeRef.current = {
      additive: event.metaKey || event.ctrlKey,
      baseSelection: new Set(selectedIdsRef.current),
      currentX: event.clientX,
      currentY: event.clientY,
      hasStarted: false,
      needsSelectionUpdate: false,
      pointerId: event.pointerId,
      startContentX: startPoint.x,
      startContentY: startPoint.y,
      startX: event.clientX,
      startY: event.clientY
    };
  }, [scrollContainerRef]);

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLElement>): void => {
    const state = marqueeRef.current;
    if (!state || state.pointerId !== event.pointerId) {
      return;
    }
    state.currentX = event.clientX;
    state.currentY = event.clientY;
    if (!state.hasStarted) {
      // Capture is only taken past the threshold, so a release outside the
      // collection never reaches it; a later hover must not start a marquee.
      if ((event.buttons & 1) === 0) {
        marqueeRef.current = null;
        return;
      }
      const distance = Math.hypot(state.currentX - state.startX, state.currentY - state.startY);
      if (distance < MARQUEE_ACTIVATION_DISTANCE_PX) {
        return;
      }
      state.hasStarted = true;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      document.body.classList.add("list-marquee-active");
      runAutoScroll();
    }
    state.needsSelectionUpdate = true;
    event.preventDefault();
  }, [runAutoScroll]);

  const handlePointerUp = useCallback((event: ReactPointerEvent<HTMLElement>): void => {
    if (cancelledPointerIdRef.current === event.pointerId) {
      cancelledPointerIdRef.current = null;
      suppressClickUntilRef.current = Date.now() + 250;
      return;
    }
    const state = marqueeRef.current;
    if (!state || state.pointerId !== event.pointerId) {
      return;
    }
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    finishMarquee(false);
  }, [finishMarquee]);

  const handlePointerCancel = useCallback((event: ReactPointerEvent<HTMLElement>): void => {
    if (marqueeRef.current?.pointerId === event.pointerId) {
      finishMarquee(true);
    }
  }, [finishMarquee]);

  const handleCollectionClickCapture = useCallback((event: ReactMouseEvent<HTMLElement>): void => {
    if (Date.now() <= suppressClickUntilRef.current) {
      suppressClickUntilRef.current = 0;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const target = event.target as HTMLElement;
    if (!isOverlayTarget(event) && !target.closest("[data-selection-id]") && !isInteractiveTarget(target)) {
      clearSelection();
    }
  }, [clearSelection]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (
        event.defaultPrevented ||
        isKeyboardInputTarget(event.target) ||
        document.querySelector("dialog[open], [aria-modal='true']")
      ) {
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
        selectAll();
        return;
      }
      if (event.key === "Escape") {
        if (marqueeRef.current?.hasStarted) {
          event.preventDefault();
          finishMarquee(true);
        } else if (selectedIdsRef.current.size > 0) {
          event.preventDefault();
          clearSelection();
        }
      }
    }

    function handleBlur(): void {
      if (marqueeRef.current?.hasStarted) {
        finishMarquee(true);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("blur", handleBlur);
      finishMarquee(true);
      document.body.classList.remove("list-marquee-active");
    };
  }, [clearSelection, finishMarquee, selectAll]);

  return useMemo(() => ({
    clearSelection,
    collectionProps: {
      onClickCapture: handleCollectionClickCapture,
      onPointerCancel: handlePointerCancel,
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp
    },
    handleItemClick,
    hasSelection: selectedIds.size > 0,
    isSelected: (id: string) => selectedIds.has(id),
    registerItem,
    selectedIds,
    selectAll,
    selectIds,
    selectionRect,
    toggleSelection
  }), [
    clearSelection,
    handleCollectionClickCapture,
    handleItemClick,
    handlePointerCancel,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    registerItem,
    selectedIds,
    selectAll,
    selectIds,
    selectionRect,
    toggleSelection
  ]);
}

function createSelectionRect(startX: number, startY: number, currentX: number, currentY: number): SelectionRect {
  return {
    height: Math.abs(currentY - startY),
    left: Math.min(startX, currentX),
    top: Math.min(startY, currentY),
    width: Math.abs(currentX - startX)
  };
}

function getContainerPoint(clientX: number, clientY: number, scrollContainer: HTMLElement): { x: number; y: number } {
  const bounds = scrollContainer.getBoundingClientRect();
  return {
    x: clientX - bounds.left - scrollContainer.clientLeft + scrollContainer.scrollLeft,
    y: clientY - bounds.top - scrollContainer.clientTop + scrollContainer.scrollTop
  };
}

function getContainerRect(bounds: DOMRect, scrollContainer: HTMLElement): SelectionRect {
  const containerBounds = scrollContainer.getBoundingClientRect();
  return {
    height: bounds.height,
    left: bounds.left - containerBounds.left - scrollContainer.clientLeft + scrollContainer.scrollLeft,
    top: bounds.top - containerBounds.top - scrollContainer.clientTop + scrollContainer.scrollTop,
    width: bounds.width
  };
}

function rectanglesIntersect(selection: SelectionRect, item: SelectionRect): boolean {
  return (
    selection.left <= item.left + item.width &&
    selection.left + selection.width >= item.left &&
    selection.top <= item.top + item.height &&
    selection.top + selection.height >= item.top
  );
}

// React events bubble through portals, so the selection toolbar and portaled
// or inline dialogs reach the collection without being part of the list.
function isOverlayTarget(event: { currentTarget: HTMLElement; target: EventTarget }): boolean {
  const target = event.target;
  return !(target instanceof Element) ||
    !event.currentTarget.contains(target) ||
    target.closest("dialog, [role='dialog'], [role='alertdialog']") !== null;
}

function isInteractiveTarget(target: HTMLElement): boolean {
  return Boolean(target.closest(
    "button, a, input, textarea, select, [role='button'], [role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], [role='option'], [contenteditable]:not([contenteditable='false']), [data-selection-ignore]"
  ));
}

function isKeyboardInputTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest(
    "input, textarea, select, [contenteditable]:not([contenteditable='false'])"
  ));
}
