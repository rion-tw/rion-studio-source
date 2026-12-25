import { Check, Eraser, ImagePlus, Loader2, Save, Trash2 } from "lucide-react";
import { type FormEvent, type JSX, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";

import { EditorNotFound, EditorPage } from "../../components/EditorPage";
import { Button } from "../../components/ui/button";
import { TagField } from "../../components/TagField";
import { Input } from "../../components/ui/input";
import { FieldHeader, FormField, FormGrid, Surface } from "../../components/ui/patterns";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { DEFAULT_ROLE_COVER_COLOR, roleCoverPlaceholderUrl } from "../../app/roleCoverPlaceholder";
import type { RoleFormState } from "../../app/types";
import { areEditorFormsEqual, createNewRoleForm, createRoleFormState } from "../../app/editorFormState";
import { useRetainedEntity } from "../../app/retainedEntity";
import { useUnsavedChangesGuard } from "../../hooks/useUnsavedChangesGuard";
import type { Translator } from "../../i18n";
import type { Game, Role } from "../../../../shared/types";
import { type ImagePick, useImagePick } from "../games/imagePick";
import { createRoleCardStyle } from "./roleCardStyle";
import { createCoverImageDataUrl } from "./roleCover";
import { RolePageSettingsFields } from "./RolePageSettingsFields";
import { Textarea } from "../../components/ui/textarea";
import { collectTags } from "../../../../shared/tags";

const MAX_ROLE_NOTES_LENGTH = 20_000;

interface RoleEditorRouteProps {
  games: Game[];
  isSaving: boolean;
  roles: Role[];
  t: Translator;
  onError: (error: unknown | null) => void;
  onClearBrowserData: (role: Role) => Promise<boolean>;
  onSave: (form: RoleFormState) => Promise<Role | undefined>;
}

interface RoleFormProps {
  coverPick: ImagePick;
  form: RoleFormState;
  games: Game[];
  isGameLocked: boolean;
  isSaving: boolean;
  roles: Role[];
  selectedRole?: Role;
  t: Translator;
  onChange: (form: RoleFormState | ((current: RoleFormState) => RoleFormState)) => void;
  onClearBrowserData: (role: Role) => Promise<boolean>;
  onError: (error: unknown | null) => void;
}

function RoleEditorRoute(props: RoleEditorRouteProps): JSX.Element {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { entity: selectedRole, isRemoved } = useRetainedEntity(
    id,
    id ? props.roles.find((role) => role.id === id) : undefined
  );

  if (id && !selectedRole) {
    return (
      <EditorNotFound
        title={props.t("editor.notFound.title")}
        description={props.t("editor.notFound.role")}
        actionLabel={props.t("editor.back.roles")}
        onAction={() => navigate("/roles", { replace: true })}
      />
    );
  }

  const requestedGameId = new URLSearchParams(location.search).get("gameId") ?? undefined;
  const requestedGame = props.games.find((game) => game.id === requestedGameId) ?? props.games[0];
  const initialForm = selectedRole ? createRoleFormState(selectedRole) : createNewRoleForm(requestedGame);
  return <RoleEditor key={`${id ?? "new"}:${requestedGameId ?? ""}`} {...props} initialForm={initialForm} isGameLocked={!id && Boolean(requestedGameId && requestedGame)} isRemoved={isRemoved} selectedRole={selectedRole} />;
}

function RoleEditor({
  games,
  initialForm,
  isGameLocked,
  isRemoved,
  isSaving,
  roles,
  selectedRole,
  t,
  onError,
  onClearBrowserData,
  onSave
}: RoleEditorRouteProps & {
  initialForm: RoleFormState;
  isGameLocked: boolean;
  isRemoved: boolean;
  selectedRole?: Role;
}): JSX.Element {
  const navigate = useNavigate();
  const initialFormRef = useRef(initialForm);
  const [form, setForm] = useState(initialForm);
  const isDirty = !areEditorFormsEqual(initialFormRef.current, form);
  const coverPick = useImagePick(
    createCoverImageDataUrl,
    (coverImage) => setForm((current) => ({ ...current, ...coverImage })),
    onError
  );
  const canSubmit = form.name.trim().length > 0 && !isRemoved && !coverPick.isProcessing;
  const confirmationOptions = useMemo(() => ({
    title: t("confirm.unsaved.title"),
    description: t("confirm.unsaved.description"),
    cancelLabel: t("confirm.unsaved.continue"),
    confirmLabel: t("confirm.unsaved.discard"),
    tone: "destructive" as const
  }), [t]);
  const allowNavigation = useUnsavedChangesGuard(isDirty, confirmationOptions, isSaving);

  function handleCancel(): void {
    navigate("/roles", { replace: true });
  }

  // A clean form has nothing to protect, so a removed role reads exactly as it
  // did before. Only unsaved work keeps the editor open.
  if (isRemoved && !isDirty) {
    return (
      <EditorNotFound
        title={t("editor.notFound.title")}
        description={t("editor.notFound.role")}
        actionLabel={t("editor.back.roles")}
        onAction={handleCancel}
      />
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const savedRole = await onSave(form);
    if (savedRole) {
      allowNavigation();
      navigate("/roles", { replace: true });
    }
  }

  return (
    <EditorPage
      backActionLabel={t("editor.back")}
      backLabel={t("editor.back.roles")}
      canSubmit={canSubmit}
      description={form.id ? t("roleForm.description.edit") : t("roleForm.description.new")}
      isSaving={isSaving}
      onCancel={handleCancel}
      onSubmit={(event) => void handleSubmit(event)}
      removedNotice={isRemoved ? t("editor.removed.notice") : undefined}
      saveIcon={form.id ? <Save size={16} /> : <Check size={16} />}
      saveLabel={form.id ? t("roleForm.saveChanges") : t("roleForm.createRole")}
      title={t(form.id ? "roleForm.title.edit" : "roleForm.title.new")}
      contentClassName="editor-layout editor-layout-role"
    >
      <RoleForm
        coverPick={coverPick}
        form={form}
        games={games}
        isGameLocked={isGameLocked}
        isSaving={isSaving}
        roles={roles}
        selectedRole={selectedRole}
        t={t}
        onChange={setForm}
        onClearBrowserData={onClearBrowserData}
        onError={onError}
      />
    </EditorPage>
  );
}

function RoleForm({
  coverPick,
  form,
  games,
  isGameLocked,
  isSaving,
  roles,
  selectedRole,
  t,
  onChange,
  onClearBrowserData,
  onError,
}: RoleFormProps): JSX.Element {
  const coverInputRef = useRef<HTMLInputElement>(null);
  const [isClearing, setIsClearing] = useState(false);
  const hasCoverPreview = Boolean(form.coverImageDataUrl);
  const previewStyle = createRoleCardStyle({
    color: form.coverImageDominantColor ?? DEFAULT_ROLE_COVER_COLOR,
    hasCoverImage: true,
    isActive: false
  });
  const gameChanged = Boolean(selectedRole && selectedRole.gameId !== form.gameId);

  async function clearBrowserData(role: Role): Promise<void> {
    setIsClearing(true);
    try {
      await onClearBrowserData(role);
    } finally {
      setIsClearing(false);
    }
  }

  function removeCoverImage(): void {
    coverPick.cancel();
    onChange((current) => ({
      ...current,
      coverImageDataUrl: undefined,
      coverImageDominantColor: undefined
    }));
    onError(null);
  }

  return (
    <>
          <div className="grid gap-4">
            <Surface className="grid gap-3 p-4" padding="none" variant="inset">
              <FormGrid columns={2}>
                <FormField
                  htmlFor="role-name"
                  label={t("roleForm.name")}
                  description={t("roleForm.nameDescription")}
                >
                  <Input
                    disabled={isSaving}
                    id="role-name"
                    maxLength={80}
                    name="name"
                    placeholder={t("roleForm.namePlaceholder")}
                    required
                    value={form.name}
                    onChange={(event) => onChange((current) => ({ ...current, name: event.target.value }))}
                  />
                </FormField>
                <FormField
                  htmlFor="role-game"
                  label={t("roleForm.game")}
                  description={isGameLocked ? t("roleForm.gameLocked") : t("roleForm.gameDescription")}
                >
                  <Select
                    value={form.gameId}
                    disabled={isGameLocked || isSaving}
                    onValueChange={(gameId) => {
                      const game = games.find((item) => item.id === gameId);
                      if (!game) return;
                      onChange((current) => ({
                        ...current,
                        gameId,
                        launchUrl: launchUrlAfterGameChange(current, game, games, selectedRole)
                      }));
                    }}
                    required
                  >
                    <SelectTrigger id="role-game"><SelectValue /></SelectTrigger>
                    <SelectContent>{games.map((game) => <SelectItem key={game.id} value={game.id}>{game.name}</SelectItem>)}</SelectContent>
                  </Select>
                  {gameChanged ? <p className="text-xs leading-5 text-warning-foreground">{t("roleForm.gameChangeWarning")}</p> : null}
                </FormField>
                <FormField
                  htmlFor="role-launch-url"
                  label={t("roleForm.launchUrl")}
                  description={t("roleForm.launchUrlDescription")}
                >
                  <Input disabled={isSaving} id="role-launch-url" type="url" value={form.launchUrl} onChange={(event) => onChange((current) => ({ ...current, launchUrl: event.target.value }))} required maxLength={2048} pattern="https?://.+" placeholder={t("roleForm.launchUrl.customPlaceholder")} />
                </FormField>
              </FormGrid>
            </Surface>

            <Surface className="grid gap-4 p-4" padding="none" variant="inset">
              <TagField
                description={t("roleForm.tagsDescription")}
                disabled={isSaving}
                id="role-tags"
                suggestions={collectTags(roles)}
                t={t}
                tags={form.tags ?? []}
                onChange={(tags) => onChange((current) => ({ ...current, tags }))}
              />
              <FormField htmlFor="role-notes" label={t("role.notes")} description={t("roleForm.notesDescription")}>
                <Textarea
                  disabled={isSaving}
                  id="role-notes"
                  maxLength={MAX_ROLE_NOTES_LENGTH}
                  placeholder={t("roleForm.notesPlaceholder")}
                  rows={5}
                  value={form.notes}
                  onChange={(event) => onChange((current) => ({ ...current, notes: event.target.value }))}
                />
              </FormField>
            </Surface>

            <RolePageSettingsFields
              disabled={isSaving}
              settings={form.pageSettings ?? { originalFonts: false }}
              t={t}
              onChange={(pageSettings) => onChange((current) => ({ ...current, pageSettings }))}
            />

            {selectedRole ? (
              <Surface className="grid gap-3 p-4" padding="none" variant="inset">
                <FieldHeader
                  title={t("roleForm.savedData")}
                  description={t("roleForm.savedDataDescription")}
                />
                <Button
                  type="button"
                  variant="destructive"
                  className="w-full"
                  onClick={() => void clearBrowserData(selectedRole)}
                  disabled={isSaving || isClearing}
                >
                  {isClearing ? <Loader2 className="spin" size={17} /> : <Eraser size={17} />}
                  {t("role.clearSavedData")}
                </Button>
              </Surface>
            ) : null}
          </div>

          <Surface className="grid gap-3 p-4" padding="none" variant="inset">
            <FieldHeader title={t("roleForm.cover")} description={t("roleForm.coverDescription")} />

            {/* Opened by the visible cover button; named, but not a separate tab stop. */}
            <input
              ref={coverInputRef}
              aria-label={t("roleForm.cover")}
              className="sr-only"
              tabIndex={-1}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(event) => void coverPick.pick(event)}
              disabled={isSaving}
            />

            {hasCoverPreview ? (
              <div
                className="role-cover-card relative aspect-[4/5] w-full overflow-hidden rounded-lg"
                style={previewStyle}
              >
                <div
                  className="absolute inset-0 bg-cover bg-center"
                  style={{ backgroundImage: `url("${form.coverImageDataUrl}")` }}
                />
              </div>
            ) : (
              <button
                className="role-cover-card relative aspect-[4/5] w-full overflow-hidden rounded-lg bg-cover bg-center text-left transition-colors"
                type="button"
                style={{
                  ...previewStyle,
                  backgroundImage: `url("${roleCoverPlaceholderUrl}")`
                }}
                onClick={() => coverInputRef.current?.click()}
                disabled={isSaving}
              >
                <div className="absolute inset-0 bg-media-black/10" />
                <div className="absolute inset-0 grid place-items-center text-center text-on-media">
                  <div className="grid gap-2 px-5">
                    <ImagePlus className="mx-auto drop-shadow-sm" size={24} />
                    <p className="role-cover-title text-xs font-medium">{t("roleForm.coverEmpty")}</p>
                  </div>
                </div>
              </button>
            )}

            {hasCoverPreview ? (
              <div className="flex gap-2">
                <Button
                  className="flex-1"
                  type="button"
                  variant="outline"
                  onClick={() => coverInputRef.current?.click()}
                  disabled={isSaving}
                >
                  <ImagePlus size={15} />
                  {t("roleForm.coverReplace")}
                </Button>
                <Button type="button" variant="ghost" onClick={removeCoverImage} disabled={isSaving}>
                  <Trash2 size={15} />
                  {t("roleForm.coverRemove")}
                </Button>
              </div>
            ) : null}
          </Surface>
    </>
  );
}

// A launch URL follows the selected game only while it is still the previous
// game's default (or blank); a URL the user typed is never replaced. Returning
// to the role's saved game restores the role's saved URL instead of that game's
// default, so a round trip cannot silently drop a custom URL.
function launchUrlAfterGameChange(
  current: RoleFormState,
  nextGame: Game,
  games: readonly Game[],
  savedRole: Role | undefined
): string {
  if (current.gameId === nextGame.id) return current.launchUrl;
  const previousDefault = games.find((game) => game.id === current.gameId)?.defaultLaunchUrl;
  // A URL on the previous game's own site follows that game, even when it
  // differs from the default by a path or a trailing slash; only a URL on
  // another site (such as a private server) is the user's custom choice.
  const followsPreviousGame = current.launchUrl.trim() === "" ||
    (previousDefault !== undefined && sameSite(current.launchUrl, previousDefault));
  if (!followsPreviousGame) return current.launchUrl;
  return savedRole?.gameId === nextGame.id ? savedRole.launchUrl : nextGame.defaultLaunchUrl;
}

function sameSite(left: string, right: string): boolean {
  try {
    return new URL(left.trim()).origin === new URL(right.trim()).origin;
  } catch {
    return left.trim() === right.trim();
  }
}

export default RoleEditorRoute;
