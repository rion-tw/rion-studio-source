import type { JSX } from "react";

import {
  DEFAULT_GAME_EFFECT_SETTINGS,
  GAME_EFFECT_DENSITIES,
  GAME_EFFECT_LEVELS,
  type GameEffectSettings
} from "../../../../shared/gameEffects";
import { gameEffectLevelLabelKeys } from "../../app/gameEffectPresentation";
import { Field, FieldHeader, FormField, FormGrid, Surface } from "../../components/ui/patterns";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import type { Translator } from "../../i18n";
import type { RolePageSettingsRecord } from "../../../../shared/generated";

interface RolePageSettingsFieldsProps {
  disabled: boolean;
  settings: RolePageSettingsRecord;
  t: Translator;
  onChange: (settings: RolePageSettingsRecord) => void;
}

/** Everything left on "Same as Settings" keeps following later changes there. */
export function RolePageSettingsFields({
  disabled,
  settings,
  t,
  onChange
}: RolePageSettingsFieldsProps): JSX.Element {
  const effects = settings.effects;
  const mode = !effects ? "shared" : effects.enabled ? "own" : "off";

  function changeMode(next: string): void {
    const { effects: current, ...rest } = settings;
    onChange(next === "shared"
      ? rest
      : { ...rest, effects: { ...DEFAULT_GAME_EFFECT_SETTINGS, ...current, enabled: next === "own" } });
  }

  function update(change: Partial<GameEffectSettings>): void {
    if (effects) onChange({ ...settings, effects: { ...effects, ...change } });
  }

  return (
    <Surface className="grid gap-3 p-4" padding="none" variant="inset">
      <FieldHeader title={t("roleForm.pageSettings")} description={t("roleForm.pageSettingsDescription")} />
      <FormGrid columns={2}>
        <FormField htmlFor="role-effects" label={t("settings.gameEffects")}>
          <Select value={mode} disabled={disabled} onValueChange={changeMode}>
            <SelectTrigger id="role-effects"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="shared">{t("roleForm.sameAsSettings")}</SelectItem>
              <SelectItem value="off">{t("roleForm.effectsOff")}</SelectItem>
              <SelectItem value="own">{t("roleForm.effectsOwn")}</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField htmlFor="role-fonts" label={t("settings.gameFonts")}>
          <Select
            value={settings.originalFonts ? "original" : "shared"}
            disabled={disabled}
            onValueChange={(value) => onChange({ ...settings, originalFonts: value === "original" })}
          >
            <SelectTrigger id="role-fonts"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="shared">{t("roleForm.sameAsSettings")}</SelectItem>
              <SelectItem value="original">{t("roleForm.fontsOriginal")}</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField htmlFor="role-frame-rate" label={t("settings.backgroundFrameRate")}>
          <Select
            value={settings.fullFrameRate ? "full" : "shared"}
            disabled={disabled}
            onValueChange={(value) => {
              const { fullFrameRate: _previous, ...rest } = settings;
              onChange(value === "full" ? { ...rest, fullFrameRate: true } : rest);
            }}
          >
            <SelectTrigger id="role-frame-rate"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="shared">{t("roleForm.sameAsSettings")}</SelectItem>
              <SelectItem value="full">{t("roleForm.alwaysFullFrameRate")}</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        {effects?.enabled ? (
          <>
            <FormField htmlFor="role-effect-level" label={t("settings.gameEffectsLevel")}>
              <Select
                value={effects.level}
                disabled={disabled}
                onValueChange={(value) => {
                  const level = GAME_EFFECT_LEVELS.find((candidate) => candidate === value);
                  if (level) update({ level });
                }}
              >
                <SelectTrigger id="role-effect-level"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {GAME_EFFECT_LEVELS.map((level) => (
                    <SelectItem key={level} value={level}>{t(gameEffectLevelLabelKeys[level])}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField htmlFor="role-effect-density" label={t("settings.gameEffectsDensity")}>
              <Select
                value={String(effects.density)}
                disabled={disabled}
                onValueChange={(value) => {
                  const density = GAME_EFFECT_DENSITIES.find((candidate) => String(candidate) === value);
                  if (density) update({ density });
                }}
              >
                <SelectTrigger id="role-effect-density"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {GAME_EFFECT_DENSITIES.map((density) => (
                    <SelectItem key={density} value={String(density)}>{`${density}%`}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <Field title={t("settings.gameEffectsBrightSkills")}>
              <Switch
                aria-label={t("settings.gameEffectsBrightSkills")}
                checked={effects.dimBrightSkills}
                disabled={disabled}
                onCheckedChange={(dimBrightSkills) => update({ dimBrightSkills })}
              />
            </Field>
            <Field title={t("settings.gameEffectsHideHits")}>
              <Switch
                aria-label={t("settings.gameEffectsHideHits")}
                checked={effects.hideHitEffects}
                disabled={disabled}
                onCheckedChange={(hideHitEffects) => update({ hideHitEffects })}
              />
            </Field>
          </>
        ) : null}
      </FormGrid>
    </Surface>
  );
}
