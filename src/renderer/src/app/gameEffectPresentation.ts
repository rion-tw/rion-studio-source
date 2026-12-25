import type { TranslationKey } from "../i18n";
import type { GameEffectLevel } from "../../../shared/gameEffects";

export const gameEffectLevelLabelKeys: Readonly<Record<GameEffectLevel, TranslationKey>> = Object.freeze({
  none: "settings.gameEffectsLevelNone",
  light: "settings.gameEffectsLevelLight",
  medium: "settings.gameEffectsLevelMedium",
  heavy: "settings.gameEffectsLevelHeavy",
  hidden: "settings.gameEffectsLevelHidden"
});
