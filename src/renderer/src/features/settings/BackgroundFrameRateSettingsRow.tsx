import { type JSX, useState } from "react";

import { BACKGROUND_FRAME_RATES, isBackgroundFrameRate } from "../../../../shared/backgroundFrameRate";
import { normalizeGameBrowserSettings } from "../../../../shared/browserFonts";
import type { GameBrowserSettings, GameBrowserSettingsPatch } from "../../../../shared/types";
import { SettingsRow } from "../../components/ui/patterns";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import type { Translator } from "../../i18n";

interface BackgroundFrameRateSettingsRowProps {
  settings: GameBrowserSettings;
  t: Translator;
  onError: (error: unknown) => void;
  onSave: (patch: GameBrowserSettingsPatch) => Promise<GameBrowserSettings>;
}

/** How fast game pages draw while the player works in another window or role. */
export function BackgroundFrameRateSettingsRow({
  settings,
  t,
  onError,
  onSave
}: BackgroundFrameRateSettingsRowProps): JSX.Element {
  const [saving, setSaving] = useState(false);

  function save(value: string): void {
    const backgroundFrameRate = Number(value);
    if (!isBackgroundFrameRate(backgroundFrameRate)) return;
    setSaving(true);
    void onSave({ backgroundFrameRate }).catch(onError).finally(() => setSaving(false));
  }

  return (
    <SettingsRow
      showDivider={false}
      title={t("settings.backgroundFrameRate")}
      description={t("settings.backgroundFrameRateDescription")}
      control={
        <Select
          disabled={saving}
          value={String(normalizeGameBrowserSettings(settings).backgroundFrameRate)}
          onValueChange={save}
        >
          <SelectTrigger aria-label={t("settings.backgroundFrameRate")} className="settings-menu-control">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BACKGROUND_FRAME_RATES.map((rate) => (
              <SelectItem key={rate} value={String(rate)}>
                {rate === 0
                  ? t("settings.backgroundFrameRateFull")
                  : t("settings.backgroundFrameRateLimit").replace("{count}", String(rate))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    />
  );
}
