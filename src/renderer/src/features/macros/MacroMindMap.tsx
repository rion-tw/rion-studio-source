import { FoldVertical, Scan, ZoomIn, ZoomOut } from "lucide-react";
import {
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import {
  Background,
  BackgroundVariant,
  MarkerType,
  Position,
  ReactFlow,
  type BuiltInEdge,
  type NodeChangeset,
  type ReactFlowInstance
} from "@xyflow/react";

import type { MacroFormState } from "../../app/types";
import { Button } from "../../components/ui/button";
import { Surface } from "../../components/ui/patterns";
import type { Translator } from "../../i18n";
import { cn } from "../../lib/utils";
import type { Macro, Role } from "../../../../shared/types";
import {
  MacroRootNode,
  MacroSettingsNode,
  MacroStepNode,
  MacroWarningNode,
  type MacroMindMapCanvasNode,
  type MacroMindMapCanvasNodeData
} from "./MacroMindMapNodes";
import {
  buildMacroMindMap,
  type MacroMindMapEdge,
  type MacroMindMapNodeData,
  type MacroMindMapModel
} from "./macroMindMapModel";
import { calculateMacroMindMapFocus } from "./macroMindMapFocus";
import { calculateMacroMindMapViewport } from "./macroMindMapViewport";

interface MacroMindMapPanelProps {
  form: MacroFormState;
  macros: Macro[];
  onClearStepSelection: () => void;
  onSelectStep: (stepId: string) => void;
  roles: Role[];
  selectedStepId?: string;
  t: Translator;
}

const macroMindMapNodeTypes = {
  macroRoot: MacroRootNode,
  macroSettings: MacroSettingsNode,
  macroStep: MacroStepNode,
  macroWarning: MacroWarningNode
};

// React Flow describes every node, in English only, as movable and deletable.
const mindMapAriaLabels = { "node.a11yDescription.default": "" };

interface NodeSize {
  height: number;
  width: number;
}

interface NodeMeasurement extends NodeSize {
  id: string;
}

export function MacroMindMapPanel({
  form,
  macros,
  onClearStepSelection,
  onSelectStep,
  roles,
  selectedStepId,
  t
}: MacroMindMapPanelProps): JSX.Element {
  const [expandedOccurrenceIds, setExpandedOccurrenceIds] = useState<Set<string>>(() => new Set());
  const [fitRevision, setFitRevision] = useState(0);
  const [hoveredNodeId, setHoveredNodeId] = useState<string>();
  const [nodeMeasurements, setNodeMeasurements] = useState<ReadonlyMap<string, NodeSize>>(() => new Map());
  const nodeHeights = useMemo(() => new Map(
    [...nodeMeasurements].map(([id, size]) => [id, Math.ceil(size.height)])
  ), [nodeMeasurements]);
  const [selectedNodeId, setSelectedNodeId] = useState<string>();
  const model = useMemo(() => buildMacroMindMap({
    expandedOccurrenceIds,
    form,
    macros,
    nodeHeights,
    roles,
    t
  }), [expandedOccurrenceIds, form, macros, nodeHeights, roles, t]);
  const selectedFocusNodeId = selectedNodeId ?? model.nodes.find((node) => (
    node.data.kind === "macroStep" && node.data.currentStepId === selectedStepId
  ))?.id;
  const activeNodeId = hoveredNodeId ?? selectedFocusNodeId;

  const toggleOccurrence = useCallback((occurrenceId: string): void => {
    if (!occurrenceId) return;
    setExpandedOccurrenceIds((current) => {
      const next = new Set(current);
      if (next.has(occurrenceId)) {
        for (const expandedId of next) {
          if (expandedId === occurrenceId || expandedId.startsWith(`${occurrenceId}/`)) {
            next.delete(expandedId);
          }
        }
      } else {
        next.add(occurrenceId);
      }
      return next;
    });
  }, []);

  const collapseAll = useCallback((): void => {
    setExpandedOccurrenceIds(new Set());
  }, []);

  const requestFit = useCallback((): void => {
    setFitRevision((current) => current + 1);
  }, []);

  const enterNode = useCallback((nodeId: string): void => {
    setHoveredNodeId((current) => current === nodeId ? current : nodeId);
  }, []);

  const leaveNode = useCallback((nodeId: string): void => {
    setHoveredNodeId((current) => current === nodeId ? undefined : current);
  }, []);

  const recordNodeMeasurements = useCallback((measurements: readonly NodeMeasurement[]): void => {
    setNodeMeasurements((current) => {
      const next = new Map(current);
      let changed = false;
      for (const measurement of measurements) {
        const { height, id, width } = measurement;
        const previous = next.get(id);
        if (height > 0 && width > 0 && (previous?.height !== height || previous.width !== width)) {
          next.set(id, { height, width });
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, []);

  return (
    <MindMapFrame
      fitRevision={fitRevision}
      activeNodeId={activeNodeId}
      model={model}
      nodeMeasurements={nodeMeasurements}
      selectedNodeId={selectedNodeId}
      selectedStepId={selectedStepId}
      t={t}
      onCollapseAll={collapseAll}
      onEnterNode={enterNode}
      onLeaveNode={leaveNode}
      onNodeMeasurementsChange={recordNodeMeasurements}
      onPaneClick={() => {
        setHoveredNodeId(undefined);
        setSelectedNodeId(undefined);
        onClearStepSelection();
      }}
      onResetView={requestFit}
      onSelectNode={setSelectedNodeId}
      onSelectStep={onSelectStep}
      onToggleOccurrence={toggleOccurrence}
    />
  );
}

interface MindMapFrameProps {
  activeNodeId?: string;
  fitRevision: number;
  model: MacroMindMapModel;
  nodeMeasurements: ReadonlyMap<string, NodeSize>;
  onCollapseAll: () => void;
  onEnterNode: (nodeId: string) => void;
  onLeaveNode: (nodeId: string) => void;
  onNodeMeasurementsChange: (measurements: readonly NodeMeasurement[]) => void;
  onPaneClick: () => void;
  onResetView: () => void;
  onSelectNode: (nodeId: string | undefined) => void;
  onSelectStep: (stepId: string) => void;
  onToggleOccurrence: (occurrenceId: string) => void;
  selectedNodeId?: string;
  selectedStepId?: string;
  t: Translator;
}

function MindMapFrame({
  activeNodeId,
  fitRevision,
  model,
  nodeMeasurements,
  onCollapseAll,
  onEnterNode,
  onLeaveNode,
  onNodeMeasurementsChange,
  onPaneClick,
  onResetView,
  onSelectNode,
  onSelectStep,
  onToggleOccurrence,
  selectedNodeId,
  selectedStepId,
  t
}: MindMapFrameProps): JSX.Element {
  const [instance, setInstance] = useState<ReactFlowInstance<MacroMindMapCanvasNode, BuiltInEdge> | null>(null);

  return (
    <section
      className="relative"
      data-macro-mind-map="inline"
    >
      <div
        className="macro-mind-map-controls pointer-events-none sticky top-0 z-[var(--layer-decoration)] flex h-0 justify-end px-2"
        data-macro-mind-map-controls
      >
        <div
          aria-label={t("mindMap.controls")}
          className="macro-mind-map-floating-controls pointer-events-auto mt-2 flex h-fit items-center gap-0.5 rounded-md border border-border/35 p-0.5"
          role="group"
        >
          <Button
            aria-label={t("mindMap.zoomOut")}
            disabled={!instance}
            size="icon"
            title={t("mindMap.zoomOut")}
            type="button"
            variant="ghost"
            onClick={() => { void instance?.zoomOut({ duration: 0 }); }}
          >
            <ZoomOut size={15} />
          </Button>
          <Button
            aria-label={t("mindMap.zoomIn")}
            disabled={!instance}
            size="icon"
            title={t("mindMap.zoomIn")}
            type="button"
            variant="ghost"
            onClick={() => { void instance?.zoomIn({ duration: 0 }); }}
          >
            <ZoomIn size={15} />
          </Button>
          <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border/50" />
          <Button
            aria-label={t("mindMap.collapseAll")}
            disabled={model.expandedOccurrenceCount === 0}
            size="icon"
            title={t("mindMap.collapseAll")}
            type="button"
            variant="ghost"
            onClick={onCollapseAll}
          >
            <FoldVertical size={15} />
          </Button>
          <Button
            aria-label={t("mindMap.resetView")}
            size="icon"
            title={t("mindMap.resetView")}
            type="button"
            variant="ghost"
            onClick={onResetView}
          >
            <Scan size={15} />
          </Button>
        </div>
      </div>

      <Surface
        data-macro-mind-map-surface
        padding="none"
        radius="md"
        variant="inset"
      >
        <MindMapCanvas
          activeNodeId={activeNodeId}
          fitRevision={fitRevision}
          instance={instance}
          model={model}
          nodeMeasurements={nodeMeasurements}
          selectedNodeId={selectedNodeId}
          selectedStepId={selectedStepId}
          t={t}
          onEnterNode={onEnterNode}
          onInit={setInstance}
          onLeaveNode={onLeaveNode}
          onNodeMeasurementsChange={onNodeMeasurementsChange}
          onPaneClick={onPaneClick}
          onSelectNode={onSelectNode}
          onSelectStep={onSelectStep}
          onToggleOccurrence={onToggleOccurrence}
        />
      </Surface>
    </section>
  );
}

function MindMapCanvas({
  activeNodeId,
  fitRevision,
  instance,
  model,
  nodeMeasurements,
  onEnterNode,
  onInit,
  onLeaveNode,
  onNodeMeasurementsChange,
  onPaneClick,
  onSelectNode,
  onSelectStep,
  onToggleOccurrence,
  selectedNodeId,
  selectedStepId,
  t
}: {
  activeNodeId?: string;
  fitRevision: number;
  instance: ReactFlowInstance<MacroMindMapCanvasNode, BuiltInEdge> | null;
  model: MacroMindMapModel;
  nodeMeasurements: ReadonlyMap<string, NodeSize>;
  onEnterNode: (nodeId: string) => void;
  onInit: (instance: ReactFlowInstance<MacroMindMapCanvasNode, BuiltInEdge>) => void;
  onLeaveNode: (nodeId: string) => void;
  onNodeMeasurementsChange: (measurements: readonly NodeMeasurement[]) => void;
  onPaneClick: () => void;
  onSelectNode: (nodeId: string | undefined) => void;
  onSelectStep: (stepId: string) => void;
  onToggleOccurrence: (occurrenceId: string) => void;
  selectedNodeId?: string;
  selectedStepId?: string;
  t: Translator;
}): JSX.Element {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const {
    height: boundsHeight,
    width: boundsWidth,
    x: boundsX,
    y: boundsY
  } = model.bounds;
  const viewportPlan = useMemo(() => calculateMacroMindMapViewport(
    { height: boundsHeight, width: boundsWidth, x: boundsX, y: boundsY },
    containerWidth
  ), [
    boundsHeight,
    boundsWidth,
    boundsX,
    boundsY,
    containerWidth
  ]);
  const focus = useMemo(
    () => calculateMacroMindMapFocus(model, activeNodeId),
    [activeNodeId, model]
  );
  // Hover and selection rebuild every node; stable data keeps the memoized node
  // contents from rendering again with them.
  const nodeData = useMemo(() => model.nodes.map((node) => ({
    ...node.data,
    collapseLabel: t("mindMap.collapseMacro").replace("{name}", () => getNodeMacroName(node.data)),
    expandLabel: t("mindMap.expandMacro").replace("{name}", () => getNodeMacroName(node.data)),
    onToggleOccurrence
  } as MacroMindMapCanvasNodeData)), [model.nodes, onToggleOccurrence, t]);
  const nodes = useMemo<MacroMindMapCanvasNode[]>(() => model.nodes.map((node, index) => ({
    ariaLabel: node.data.ariaLabel,
    connectable: false,
    data: nodeData[index],
    deletable: false,
    draggable: false,
    focusable: true,
    id: node.id,
    className: cn(
      "macro-mind-map-node",
      focus && focus.nodeIds.has(node.id) && "macro-mind-map-node-focused",
      focus && !focus.nodeIds.has(node.id) && "macro-mind-map-node-dimmed",
      node.id === activeNodeId && "macro-mind-map-node-active"
    ),
    // Controlled projections must retain measured dimensions: otherwise React Flow
    // hides every rebuilt node and re-observes it during hover/selection updates.
    measured: nodeMeasurements.get(node.id),
    position: node.position,
    selected: node.id === selectedNodeId || (
      node.data.kind === "macroStep" &&
      node.data.currentStepId !== undefined &&
      node.data.currentStepId === selectedStepId
    ),
    selectable: true,
    sourcePosition: Position.Bottom,
    style: { width: node.width },
    targetPosition: Position.Top,
    type: node.type,
    width: node.width
  })), [activeNodeId, focus, model.nodes, nodeData, nodeMeasurements, selectedNodeId, selectedStepId]);
  const edges = useMemo<BuiltInEdge[]>(
    () => model.edges.map((edge) => toCanvasEdge(edge, focus)),
    [focus, model.edges]
  );
  const handleNodesChange = useCallback((changes: NodeChangeset<MacroMindMapCanvasNode>): void => {
    const measurements = changes.getByType("dimensions").flatMap((change) => (
      change.dimensions?.height
        ? [{ ...change.dimensions, id: change.id }]
        : []
    ));
    if (measurements.length > 0) onNodeMeasurementsChange(measurements);
  }, [onNodeMeasurementsChange]);

  function selectNode(node: MacroMindMapCanvasNode): void {
    onSelectNode(node.id);
    if (node.data.kind === "macroStep" && node.data.currentStepId) {
      onSelectStep(node.data.currentStepId);
    }
  }

  // Selection is controlled here, so the focused node needs its own key handling.
  // Only the node itself matches; keys on its expand button stay with the button.
  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.key !== "Enter" && event.key !== " ") return;
    const node = nodes.find((candidate) => candidate.id === (event.target as HTMLElement).dataset.id);
    if (!node) return;
    event.preventDefault();
    selectNode(node);
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const updateWidth = (width: number): void => {
      const roundedWidth = Math.round(width);
      if (roundedWidth > 0) {
        setContainerWidth((current) => current === roundedWidth ? current : roundedWidth);
      }
    };
    updateWidth(canvas.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) updateWidth(entry.contentRect.width);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!instance) return;
    void instance.setViewport(viewportPlan.viewport, { duration: 0 });
  }, [fitRevision, instance, model.structureKey, viewportPlan]);

  return (
    <div
      ref={canvasRef}
      aria-label={t("mindMap.canvas")}
      className="w-full"
      data-macro-mind-map-horizontal-overflow={viewportPlan.horizontalOverflow ? "true" : "false"}
      data-macro-mind-map-canvas
      data-macro-mind-map-zoom={viewportPlan.zoom}
      role="region"
      style={{ height: viewportPlan.height }}
      onKeyDown={handleKeyDown}
    >
      <ReactFlow<MacroMindMapCanvasNode, BuiltInEdge>
        ariaLabelConfig={mindMapAriaLabels}
        defaultViewport={viewportPlan.viewport}
        edges={edges}
        edgesFocusable={false}
        elementsSelectable
        // The canvas paints its own themed surface; the library must not follow the OS scheme.
        forceColorMode="light"
        maxZoom={1.8}
        minZoom={0.18}
        nodeTypes={macroMindMapNodeTypes}
        nodes={nodes}
        nodesConnectable={false}
        nodesDraggable={false}
        nodesFocusable
        panOnDrag
        preventScrolling={false}
        proOptions={{ hideAttribution: true }}
        zoomOnDoubleClick={false}
        zoomOnScroll={false}
        onInit={onInit}
        onNodesChange={handleNodesChange}
        onNodeClick={(_event, node) => selectNode(node)}
        onNodeMouseEnter={(_event, node) => onEnterNode(node.id)}
        onNodeMouseLeave={(_event, node) => onLeaveNode(node.id)}
        onPaneClick={() => {
          onSelectNode(undefined);
          onPaneClick();
        }}
      >
        <Background
          color="hsl(var(--border) / 0.48)"
          gap={24}
          size={1}
          variant={BackgroundVariant.Dots}
        />
      </ReactFlow>
    </div>
  );
}

function toCanvasEdge(
  edge: MacroMindMapEdge,
  focus: ReturnType<typeof calculateMacroMindMapFocus>
): BuiltInEdge {
  const isFocused = focus?.edgeIds.has(edge.id) ?? false;
  const isDimmed = Boolean(focus) && !isFocused;
  const color = isFocused
    ? "hsl(var(--foreground) / 0.9)"
    : edge.kind === "warning"
    ? "hsl(var(--warning-foreground))"
    : edge.kind === "wait" || edge.kind === "trigger"
      ? "hsl(var(--foreground) / 0.62)"
      : "hsl(var(--muted-foreground) / 0.55)";
  return {
    className: cn(
      "macro-mind-map-edge",
      `macro-mind-map-edge-${edge.kind}`,
      isFocused && "macro-mind-map-edge-focused",
      isDimmed && "macro-mind-map-edge-dimmed"
    ),
    id: edge.id,
    label: edge.label,
    labelBgBorderRadius: 10,
    labelBgPadding: [8, 4],
    labelBgStyle: { fill: "hsl(var(--glass-popover))" },
    labelStyle: { fill: "hsl(var(--foreground))", fontSize: 10, fontWeight: 650 },
    markerEnd: { color, height: 12, type: MarkerType.ArrowClosed, width: 12 },
    pathOptions: { borderRadius: 18, offset: 20 },
    source: edge.source,
    style: {
      stroke: color,
      strokeDasharray: edge.kind === "trigger" || edge.kind === "settings" ? "6 5" : undefined,
      strokeWidth: isFocused ? 2.4 : edge.kind === "wait" || edge.kind === "trigger" ? 1.8 : 1.35
    },
    target: edge.target,
    type: "smoothstep"
  };
}

function getNodeMacroName(data: MacroMindMapNodeData): string {
  return data.kind === "macroStep" && data.call ? data.call.targetName : "";
}
