import { Check, Eraser, Save } from "lucide-react";

import { type FormEvent, type JSX, type PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react";

import { useNavigate, useParams } from "react-router";

import { EditorNotFound, EditorPage } from "../../components/EditorPage";

import { Button } from "../../components/ui/button";

import { Input } from "../../components/ui/input";

import { FieldHeader, FormField, HelpPanel, Surface } from "../../components/ui/patterns";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";

import { areEditorFormsEqual, createNewWorkspaceForm, createWorkspaceFormState } from "../../app/editorFormState";
import { useRetainedEntity } from "../../app/retainedEntity";

import type { WorkspaceFormState } from "../../app/types";

import { useUnsavedChangesGuard } from "../../hooks/useUnsavedChangesGuard";

import { getPointerDragTargetId, usePointerDrag } from "../../hooks/usePointerDrag";

import type { Translator } from "../../i18n";

import { cn } from "../../lib/utils";

import type { Game, LaunchWorkspace, LaunchWorkspaceSlot, Role, RoleStatus, WorkspaceLayoutTemplate } from "../../../../shared/types";

import { workspaceLayoutTemplates } from "../../../../shared/workspaceLayout";

import { formatWorkspaceResizeRatio, snapWorkspaceResizePosition } from "../../../../shared/workspaceResize";

import { workspaceTemplateIcons, workspaceTemplateLabelKeys } from "./workspaceConstants";

import { applyWorkspaceSplits, applyWorkspaceTemplate, assignRoleToWorkspaceSlot, assignWebToWorkspaceSlot, clearMissingWorkspaceRoles, createWorkspaceSlotBackground, getWorkspaceResizeAffectedSlotIndexes, getWorkspaceSplitRange, getWorkspaceSplits, mergeWorkspaceRuntimeOverrides, swapWorkspaceSlotRoles, type WorkspaceSplitAxis } from "./workspaceLayoutUtils";

import { WorkspaceHelpSection, WorkspaceResizeHandles, WorkspaceSlotDropZone } from "./WorkspaceLayoutControls";


interface WorkspaceEditorRouteProps {
  games: Game[];
  isSaving: boolean;
  roles: Role[];
  statusByRole: Map<string, RoleStatus>;
  t: Translator;
  workspaces: LaunchWorkspace[];
  onSave: (form: WorkspaceFormState) => Promise<LaunchWorkspace | undefined>;
}

function WorkspaceEditorRoute(props: WorkspaceEditorRouteProps): JSX.Element {
  const { id } = useParams();
  const navigate = useNavigate();
  const { entity: selectedWorkspace, isRemoved } = useRetainedEntity(
    id,
    id ? props.workspaces.find((workspace) => workspace.id === id) : undefined
  );

  if (id && !selectedWorkspace) {
    return (
      <EditorNotFound
        title={props.t("editor.notFound.title")}
        description={props.t("editor.notFound.workspace")}
        actionLabel={props.t("editor.back.workspaces")}
        onAction={() => navigate("/workspaces", { replace: true })}
      />
    );
  }

  const initialForm = selectedWorkspace
    ? createWorkspaceFormState(selectedWorkspace)
    : createNewWorkspaceForm(props.workspaces, props.t);
  return (
    <WorkspaceEditor
      key={id ?? "new"}
      {...props}
      initialForm={initialForm}
      isRemoved={isRemoved}
      persistedSlots={selectedWorkspace?.slots}
    />
  );
}

function WorkspaceEditor({
  initialForm,
  games,
  isRemoved,
  isSaving,
  roles,
  statusByRole,
  t,
  onSave,
  persistedSlots
}: WorkspaceEditorRouteProps & {
  initialForm: WorkspaceFormState;
  isRemoved: boolean;
  persistedSlots?: LaunchWorkspaceSlot[];
}): JSX.Element {
  const navigate = useNavigate();
  const initialFormRef = useRef(initialForm);
  const persistedSlotsRef = useRef(persistedSlots ?? initialForm.slots);
  const [form, setForm] = useState(initialForm);
  const isDirty = !areEditorFormsEqual(initialFormRef.current, form);
  const canSubmit = form.name.trim().length > 0;
  const confirmationOptions = useMemo(() => ({
    title: t("confirm.unsaved.title"),
    description: t("confirm.unsaved.description"),
    cancelLabel: t("confirm.unsaved.continue"),
    confirmLabel: t("confirm.unsaved.discard"),
    tone: "destructive" as const
  }), [t]);
  const allowNavigation = useUnsavedChangesGuard(isDirty, confirmationOptions, isSaving);

  useEffect(() => {
    if (!persistedSlots || persistedSlotsRef.current === persistedSlots) {
      return;
    }

    const previousPersistedSlots = persistedSlotsRef.current;
    setForm((current) => {
      const slots = mergeWorkspaceRuntimeOverrides(current.slots, previousPersistedSlots, persistedSlots);
      return slots === current.slots ? current : { ...current, slots };
    });
    initialFormRef.current = {
      ...initialFormRef.current,
      slots: mergeWorkspaceRuntimeOverrides(
        initialFormRef.current.slots,
        previousPersistedSlots,
        persistedSlots
      )
    };
    persistedSlotsRef.current = persistedSlots;
  }, [persistedSlots]);

  function handleCancel(): void {
    navigate("/workspaces", { replace: true });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const savedWorkspace = await onSave({ ...form, slots: clearMissingWorkspaceRoles(form.slots, roles) });
    if (savedWorkspace) {
      allowNavigation();
      navigate("/workspaces", { replace: true });
    }
  }

  // A clean form has nothing to protect, so a removed workspace reads exactly
  // as it did before. Only unsaved work keeps the editor open.
  if (isRemoved && !isDirty) {
    return (
      <EditorNotFound
        title={t("editor.notFound.title")}
        description={t("editor.notFound.workspace")}
        actionLabel={t("editor.back.workspaces")}
        onAction={handleCancel}
      />
    );
  }

  return (
    <EditorPage
      backActionLabel={t("editor.back")}
      backLabel={t("editor.back.workspaces")}
      canSubmit={canSubmit && !isRemoved}
      description={form.id ? t("workspaceForm.description.edit") : t("workspaceForm.description.new")}
      isSaving={isSaving}
      onCancel={handleCancel}
      onSubmit={(event) => void handleSubmit(event)}
      removedNotice={isRemoved ? t("editor.removed.notice") : undefined}
      saveIcon={form.id ? <Save size={16} /> : <Check size={16} />}
      saveLabel={form.id ? t("workspaceForm.saveChanges") : t("workspaceForm.createWorkspace")}
      title={t(form.id ? "workspaceForm.title.edit" : "workspaceForm.title.new")}
    >
      <WorkspaceLayoutFormEditor
        form={form}
        games={games}
        isSaving={isSaving}
        roles={roles}
        statusByRole={statusByRole}
        t={t}
        onChange={setForm}
      />
    </EditorPage>
  );
}

interface WorkspaceLayoutFormEditorProps {
  form: WorkspaceFormState;
  games: Game[];
  isSaving: boolean;
  onChange: (form: WorkspaceFormState) => void;
  roles: Role[];
  statusByRole: Map<string, RoleStatus>;
  t: Translator;
}

export interface WorkspaceActiveResize {
  affectedSlotIndexes: number[];
  axis: WorkspaceSplitAxis;
  splitIndex: number;
}

const KEYBOARD_RESIZE_STEP = 0.01;

type WorkspacePointerDragPayload =
  | { type: "role"; roleId: string }
  | { type: "slot"; slotIndex: number };

function WorkspaceLayoutFormEditor({
  form,
  games,
  isSaving,
  onChange,
  roles,
  statusByRole,
  t
}: WorkspaceLayoutFormEditorProps): JSX.Element {
  const [activeResize, setActiveResize] = useState<WorkspaceActiveResize | null>(null);
  const [dragSlots, setDragSlots] = useState<LaunchWorkspaceSlot[] | null>(null);
  const [selectedSlotIndex, setSelectedSlotIndex] = useState(0);
  // "Role" chosen for an empty slot whose role the user still has to pick.
  const [pendingRoleSlotIndex, setPendingRoleSlotIndex] = useState<number | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const resizeAbortRef = useRef<AbortController | null>(null);
  const roleById = useMemo(() => new Map(roles.map((role) => [role.id, role])), [roles]);
  const gameNameById = useMemo(() => new Map(games.map((game) => [game.id, game.name])), [games]);
  const slots = dragSlots ?? form.slots;
  const assignedSlotByRoleId = new Map(
    slots.flatMap((slot, index) => (slot.roleId ? [[slot.roleId, index] as const] : []))
  );
  const selectedSlot = slots[selectedSlotIndex] ?? slots[0];
  const selectedSlotPicksRole = !selectedSlot?.web &&
    (Boolean(selectedSlot?.roleId) || pendingRoleSlotIndex === selectedSlotIndex);
  const selectedSlotLabel = t("workspaces.slot").replace("{index}", String(selectedSlotIndex + 1));
  const workspaceDrag = usePointerDrag<WorkspacePointerDragPayload>({
    disabled: isSaving,
    getScrollContainer: (_payload, clientX, clientY) =>
      document.elementFromPoint?.(clientX, clientY)
        ?.closest<HTMLElement>("[data-workspace-role-scroll]")
      ?? document.querySelector<HTMLElement>("#app-editor-form"),
    getTargetId: (clientX, clientY) =>
      getPointerDragTargetId(clientX, clientY, "data-workspace-slot-index"),
    onDrop: (payload, targetId) => {
      const targetSlotIndex = Number(targetId);
      if (!Number.isInteger(targetSlotIndex) || targetSlotIndex < 0 || targetSlotIndex >= slots.length) {
        return;
      }
      setSelectedSlotIndex(targetSlotIndex);
      if (payload.type === "slot") {
        updateSlots(swapWorkspaceSlotRoles(slots, payload.slotIndex, targetSlotIndex));
      } else {
        updateSlots(assignRoleToWorkspaceSlot(slots, targetSlotIndex, payload.roleId));
      }
    }
  });

  useEffect(() => {
    resizeAbortRef.current?.abort();
    resizeAbortRef.current = null;
    setActiveResize(null);
    setDragSlots(null);
  }, [form.id, form.template, form.slots]);

  useEffect(() => () => resizeAbortRef.current?.abort(), []);

  useEffect(() => {
    setSelectedSlotIndex((current) => Math.min(current, Math.max(form.slots.length - 1, 0)));
  }, [form.slots.length]);

  function updateSlots(nextSlots: LaunchWorkspaceSlot[]): void {
    onChange({
      ...form,
      slots: nextSlots
    });
  }

  function handleTemplateChange(template: WorkspaceLayoutTemplate): void {
    const nextSlots = applyWorkspaceTemplate(slots, template);
    setPendingRoleSlotIndex(null);

    onChange({
      ...form,
      template,
      slots: nextSlots
    });
    setSelectedSlotIndex((current) => Math.min(current, Math.max(nextSlots.length - 1, 0)));
  }

  function handleRoleSelect(roleId: string): void {
    setPendingRoleSlotIndex(null);
    updateSlots(assignRoleToWorkspaceSlot(slots, selectedSlotIndex, roleId));
  }

  function handleContentTypeChange(contentType: string): void {
    setPendingRoleSlotIndex(null);
    if (contentType === "role") {
      // Only an unassigned role fills the slot automatically; moving a role
      // out of another slot stays an explicit choice in the role list.
      const availableRoleId = roles.find((role) => !assignedSlotByRoleId.has(role.id))?.id;
      if (!availableRoleId) setPendingRoleSlotIndex(selectedSlotIndex);
      updateSlots(assignRoleToWorkspaceSlot(
        assignWebToWorkspaceSlot(slots, selectedSlotIndex, undefined),
        selectedSlotIndex,
        availableRoleId ?? selectedSlot?.roleId
      ));
    } else if (contentType === "web") {
      updateSlots(assignWebToWorkspaceSlot(
        slots,
        selectedSlotIndex,
        selectedSlot?.web ?? {}
      ));
    } else {
      updateSlots(assignRoleToWorkspaceSlot(
        assignWebToWorkspaceSlot(slots, selectedSlotIndex, undefined),
        selectedSlotIndex,
        undefined
      ));
    }
  }

  function handleClearSelectedSlot(): void {
    setPendingRoleSlotIndex(null);
    updateSlots(assignRoleToWorkspaceSlot(
      assignWebToWorkspaceSlot(slots, selectedSlotIndex, undefined),
      selectedSlotIndex,
      undefined
    ));
  }

  function nudgeSplit(axis: WorkspaceSplitAxis, splitIndex: number, direction: -1 | 1): void {
    const splits = getWorkspaceSplits(form.template, slots);
    const { max, min } = getWorkspaceSplitRange(form.template, splits, axis, splitIndex);
    const position = Math.min(max, Math.max(min, splits[axis][splitIndex] + direction * KEYBOARD_RESIZE_STEP));
    if (position === splits[axis][splitIndex]) {
      return;
    }
    splits[axis][splitIndex] = position;
    updateSlots(applyWorkspaceSplits(form.template, slots, splits));
  }

  function startResize(
    event: ReactPointerEvent<HTMLButtonElement>,
    axis: WorkspaceSplitAxis,
    splitIndex: number
  ): void {
    if (isSaving || !previewRef.current) {
      return;
    }

    event.preventDefault();
    const previewBounds = previewRef.current.getBoundingClientRect();
    const initialSplits = getWorkspaceSplits(form.template, slots);
    const splitRange = getWorkspaceSplitRange(form.template, initialSplits, axis, splitIndex);
    const initialPosition = initialSplits[axis][splitIndex];
    if (initialPosition === undefined) {
      return;
    }

    resizeAbortRef.current?.abort();
    const controller = new AbortController();
    resizeAbortRef.current = controller;
    const affectedSlotIndexes = getWorkspaceResizeAffectedSlotIndexes(form.template, slots, axis, splitIndex);
    let nextSlots = slots;
    let pendingPointerPosition: { clientX: number; clientY: number } | undefined;
    let resizeFrameId: number | undefined;
    let previousPosition = initialPosition;
    setActiveResize({ affectedSlotIndexes, axis, splitIndex });

    const applyPointerPosition = ({ clientX, clientY }: { clientX: number; clientY: number }): void => {
      const pointerPosition =
        axis === "vertical"
          ? (clientX - previewBounds.left) / previewBounds.width
          : (clientY - previewBounds.top) / previewBounds.height;
      const nextSplits = {
        horizontal: [...initialSplits.horizontal],
        vertical: [...initialSplits.vertical]
      };

      const snappedPosition = snapWorkspaceResizePosition(pointerPosition, {
        initialPosition,
        max: splitRange.max,
        min: splitRange.min,
        previousPosition
      });
      if (Math.abs(snappedPosition - previousPosition) < 0.000_001) {
        return;
      }

      previousPosition = snappedPosition;
      nextSplits[axis][splitIndex] = snappedPosition;
      nextSlots = applyWorkspaceSplits(form.template, slots, nextSplits);
      setDragSlots(nextSlots);
    };

    const cancelScheduledResize = (): void => {
      if (resizeFrameId !== undefined) {
        window.cancelAnimationFrame(resizeFrameId);
        resizeFrameId = undefined;
      }
      pendingPointerPosition = undefined;
    };

    const flushScheduledResize = (): void => {
      if (resizeFrameId !== undefined) {
        window.cancelAnimationFrame(resizeFrameId);
        resizeFrameId = undefined;
      }
      const pointerPosition = pendingPointerPosition;
      pendingPointerPosition = undefined;
      if (pointerPosition) {
        applyPointerPosition(pointerPosition);
      }
    };

    const handlePointerMove = (pointerEvent: PointerEvent): void => {
      if (pointerEvent.pointerId !== event.pointerId) {
        return;
      }

      pendingPointerPosition = {
        clientX: pointerEvent.clientX,
        clientY: pointerEvent.clientY
      };
      if (resizeFrameId === undefined) {
        resizeFrameId = window.requestAnimationFrame(() => {
          resizeFrameId = undefined;
          const pointerPosition = pendingPointerPosition;
          pendingPointerPosition = undefined;
          if (pointerPosition) {
            applyPointerPosition(pointerPosition);
          }
        });
      }
    };

    const settleResize = (commit: boolean): void => {
      if (controller.signal.aborted) {
        return;
      }

      if (commit) {
        flushScheduledResize();
      } else {
        cancelScheduledResize();
      }
      controller.abort();
      if (resizeAbortRef.current === controller) {
        resizeAbortRef.current = null;
      }
      setActiveResize(null);
      setDragSlots(null);

      if (commit && nextSlots !== slots) {
        updateSlots(nextSlots);
      }
    };

    const handlePointerUp = (pointerEvent: PointerEvent): void => {
      if (pointerEvent.pointerId === event.pointerId) {
        settleResize(true);
      }
    };
    const handlePointerCancel = (pointerEvent: PointerEvent): void => {
      if (pointerEvent.pointerId === event.pointerId) {
        settleResize(false);
      }
    };
    const handleKeyDown = (keyboardEvent: KeyboardEvent): void => {
      if (keyboardEvent.key === "Escape") {
        keyboardEvent.preventDefault();
        keyboardEvent.stopImmediatePropagation();
        settleResize(false);
      }
    };

    controller.signal.addEventListener("abort", cancelScheduledResize, { once: true });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    window.addEventListener("pointermove", handlePointerMove, {
      passive: true,
      signal: controller.signal
    });
    window.addEventListener("pointerup", handlePointerUp, { signal: controller.signal });
    window.addEventListener("pointercancel", handlePointerCancel, { signal: controller.signal });
    window.addEventListener("blur", () => settleResize(false), { signal: controller.signal });
    window.addEventListener("keydown", handleKeyDown, {
      capture: true,
      signal: controller.signal
    });
  }

  return (
    <div className="grid gap-4">
      <div className="workspace-editor-fields grid gap-4">
        <Surface className="p-4" padding="none" variant="inset">
          <FormField
            htmlFor="workspace-name"
            label={t("workspaceForm.name")}
            description={t("workspaceForm.nameDescription")}
          >
            <Input
              disabled={isSaving}
              id="workspace-name"
              maxLength={80}
              name="name"
              placeholder={t("workspaceForm.namePlaceholder")}
              required
              value={form.name}
              onChange={(event) => onChange({ ...form, name: event.target.value })}
            />
          </FormField>
        </Surface>
        <Surface className="p-4" padding="none" variant="inset">
          <FormField
            htmlFor="workspace-layout"
            label={t("workspaces.layout")}
            description={t("workspaces.layoutDescription")}
          >
            <Select
              disabled={isSaving}
              value={form.template}
              onValueChange={(template) => handleTemplateChange(template as WorkspaceLayoutTemplate)}
            >
              <SelectTrigger id="workspace-layout" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {workspaceLayoutTemplates.map((template) => {
                  const Icon = workspaceTemplateIcons[template];

                  return (
                    <SelectItem
                      key={template}
                      data-workspace-layout-option={template}
                      value={template}
                    >
                      <Icon className="size-4 shrink-0" aria-hidden="true" />
                      <span>{t(workspaceTemplateLabelKeys[template])}</span>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </FormField>
        </Surface>

      </div>

      <Surface
        className="workspace-editor-surface grid overflow-hidden"
        padding="none"
        variant="panel"
      >
        <div className="grid gap-3 p-4">
          <div
            ref={previewRef}
            data-workspace-layout-preview
            className="relative aspect-[8/5] min-h-[320px] overflow-hidden"
          >
            {slots.map((slot, index) => {
              const role = slot.roleId ? roleById.get(slot.roleId) : undefined;

              return (
                <WorkspaceSlotDropZone
                  key={slot.id}
                  index={index}
                  isDragging={workspaceDrag.activePayload?.type === "slot" && workspaceDrag.activePayload.slotIndex === index}
                  isDropTarget={workspaceDrag.targetId === String(index) && !(
                    workspaceDrag.activePayload?.type === "slot" && workspaceDrag.activePayload.slotIndex === index
                  )}
                  isSelected={index === selectedSlotIndex}
                  isSaving={isSaving}
                  launchGameName={role ? gameNameById.get(role.gameId) : undefined}
                  role={role}
                  web={slot.web}
                  rect={slot.rect}
                  resizeIndicator={
                    activeResize?.affectedSlotIndexes.includes(index)
                      ? formatWorkspaceResizeRatio(slot.rect)
                      : undefined
                  }
                  t={t}
                  onClick={() => setSelectedSlotIndex(index)}
                  onSlotPointerDown={(event) => workspaceDrag.start(event, { type: "slot", slotIndex: index })}
                />
              );
            })}

            <WorkspaceResizeHandles
              activeResize={activeResize}
              disabled={isSaving}
              template={form.template}
              slots={slots}
              t={t}
              onNudge={nudgeSplit}
              onResizeStart={startResize}
            />
          </div>
        </div>

        <div
          data-workspace-role-panel
          className="workspace-editor-sidebar flex min-h-0 flex-col border-t border-border"
        >
          <div className="flex shrink-0 items-start justify-between gap-3 p-4 pb-3">
            <FieldHeader
              title={t("workspaces.contentPicker")}
              description={t("workspaces.contentPickerDescription").replace("{slot}", () => selectedSlotLabel)}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              title={t("workspaces.clearSelectedSlot")}
              aria-label={t("workspaces.clearSelectedSlot")}
              onClick={handleClearSelectedSlot}
              disabled={isSaving || (!selectedSlot?.roleId && !selectedSlot?.web &&
                pendingRoleSlotIndex !== selectedSlotIndex)}
            >
              <Eraser size={15} />
            </Button>
          </div>
          <div className="grid gap-3 px-4 pb-4">
            <FormField htmlFor="workspace-slot-content" label={t("workspaces.contentType")}>
              <Select
                disabled={isSaving}
                value={selectedSlot?.web ? "web" : selectedSlotPicksRole ? "role" : "empty"}
                onValueChange={handleContentTypeChange}
              >
                <SelectTrigger id="workspace-slot-content" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="empty">{t("workspaces.content.empty")}</SelectItem>
                  <SelectItem value="role">{t("workspaces.content.role")}</SelectItem>
                  <SelectItem value="web">{t("workspaces.content.web")}</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </div>
          {!selectedSlotPicksRole ? null : (
          <div
            data-workspace-role-scroll
            className="workspace-editor-role-list max-h-[clamp(320px,45vh,440px)] overflow-x-hidden overflow-y-auto"
          >
            <div
              data-workspace-role-list
              className="grid auto-rows-max content-start gap-2 px-4 pb-4 pt-0.5"
            >
              {roles.length === 0 ? (
                <p className="text-xs leading-5 text-muted-foreground">{t("workspaces.noRoles")}</p>
              ) : (
                roles.map((role) => {
                  const assignedSlotIndex = assignedSlotByRoleId.get(role.id);
                  const isAssigned = assignedSlotIndex !== undefined;
                  const isSelectedSlotRole = selectedSlot?.roleId === role.id;
                  const status = statusByRole.get(role.id);
                  const launchGameName = gameNameById.get(role.gameId) ?? role.launchUrl;

                  return (
                    <button
                      key={role.id}
                      data-workspace-role-id={role.id}
                      className={cn(
                        "glass-control flex h-[52px] min-w-0 touch-none items-center gap-2 rounded-lg p-2 text-left transition-[background-color,opacity]",
                        isSelectedSlotRole && "border-activity/45 bg-activity/12 text-foreground",
                        isAssigned && !isSelectedSlotRole && "border-activity/25 bg-activity/6",
                        workspaceDrag.activePayload?.type === "role" && workspaceDrag.activePayload.roleId === role.id
                          ? "cursor-grabbing opacity-50"
                          : "cursor-grab"
                      )}
                      type="button"
                      disabled={isSaving}
                      onClick={() => handleRoleSelect(role.id)}
                      onPointerDown={(event) => workspaceDrag.start(event, { type: "role", roleId: role.id })}
                    >
                      <div
                        className="size-8 shrink-0 rounded-md bg-cover bg-center ring-1 ring-inset ring-border/60"
                        style={createWorkspaceSlotBackground(role)}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="min-w-0 truncate text-xs font-semibold">
                          <span className="min-w-0 truncate">{role.name}</span>
                        </p>
                        <p className="mt-0.5 truncate text-micro font-medium text-muted-foreground">
                          {launchGameName}
                          {status ? ` · ${t(status.state === "launching" ? "status.launching"
                            : status.state === "stopping" ? "status.stopping" : "status.running")}` : ""}
                        </p>
                      </div>
                      {isAssigned ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-xs bg-background/40 px-1.5 py-1 text-caption font-semibold text-muted-foreground">
                          {isSelectedSlotRole ? <Check size={13} /> : null}
                          {t("workspaces.slotShort").replace("{index}", String(assignedSlotIndex + 1))}
                        </span>
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>
          </div>
          )}
        </div>
      </Surface>

      <div className="grid gap-4">
        <HelpPanel data-workspace-help="editing">
          <WorkspaceHelpSection title={t("workspaces.help.editingTitle")}>
            <li>{t("workspaces.help.editingAssign")}</li>
            <li>{t("workspaces.help.editingResize")}</li>
            <li>{t("workspaces.help.editingTemplate")}</li>
          </WorkspaceHelpSection>
        </HelpPanel>

        <HelpPanel data-workspace-help="launch">
          <WorkspaceHelpSection title={t("workspaces.help.launchTitle")}>
            <li>{t("workspaces.help.launchRequirements")}</li>
            <li>{t("workspaces.help.launchWindow")}</li>
          </WorkspaceHelpSection>
        </HelpPanel>

        <HelpPanel data-workspace-help="runtime">
          <WorkspaceHelpSection title={t("workspaces.help.runtimeTitle")}>
            <li>{t("workspaces.help.runtimeZoom")}</li>
            <li>{t("workspaces.help.runtimeResource")}</li>
          </WorkspaceHelpSection>
        </HelpPanel>
      </div>
    </div>
  );
}

export default WorkspaceEditorRoute;
