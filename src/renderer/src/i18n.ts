import { MACRO_DELAY_MAX_MS, MACRO_KEY_HOLD_DURATION_MIN_MS } from "../../shared/macroSettings";
import type { AppLanguage } from "../../shared/types";
import en from "./i18n/en.json";

export type Language = AppLanguage;
export type TranslationKey = keyof typeof en;
export type Translator = (key: TranslationKey) => string;
export type TranslationDictionary = Record<TranslationKey, string>;

export const languages: Language[] = ["en", "zh-TW", "zh-CN", "ja"];

const fallbackTranslations = en as TranslationDictionary;
const loadedTranslations: Partial<Record<Language, TranslationDictionary>> = {
  en: fallbackTranslations
};

const translationLoaders: Record<Language, () => Promise<TranslationDictionary>> = {
  en: async () => fallbackTranslations,
  "zh-TW": async () => ((await import("./i18n/zh-TW.json")).default as TranslationDictionary),
  "zh-CN": async () => ((await import("./i18n/zh-CN.json")).default as TranslationDictionary),
  ja: async () => ((await import("./i18n/ja.json")).default as TranslationDictionary)
};

const knownErrorMessages: Partial<Record<string, TranslationKey>> = {
  "Rion Studio desktop bridge is unavailable. Restart the app after rebuilding.": "error.desktopBridgeUnavailable",
  "Rion Studio data did not load within 15 seconds.": "error.appDataTimeout",
  "Legal acceptance status did not load within 15 seconds.": "error.legalStatusTimeout",
  "Role not found.": "error.roleNotFound",
  "Role order is invalid.": "error.roleOrderInvalid",
  "Role name is required.": "error.roleNameRequired",
  "Role cover image must be an image file.": "error.roleCoverFileInvalid",
  "Role cover image is too large.": "error.roleCoverTooLarge",
  "Unable to process role cover image.": "error.roleCoverProcessFailed",
  "Role cover dominant color must be a valid hex color.": "error.roleCoverColorInvalid",
  "A role with this name already exists.": "error.roleNameDuplicate",
  "A game window with this name already exists.": "error.gameWindowNameDuplicate",
  "Game not found.": "error.gameNotFound",
  "A game with this name already exists.": "error.gameNameDuplicate",
  "Game icon must be an image up to 1.5 MB.": "error.gameIconFileInvalid",
  "Unable to process game icon.": "error.gameIconProcessFailed",
  "Game cover must be a PNG, JPEG, WebP, or GIF image up to 8 MB.": "error.gameCoverFileInvalid",
  "Unable to process game cover.": "error.gameCoverProcessFailed",
  "Game cover is too large after processing.": "error.gameCoverTooLarge",
  "Only built-in games can be reset.": "error.gameNotBuiltin",
  "Built-in games cannot be deleted.": "error.gameBuiltinDeleteForbidden",
  "Move or delete assigned roles before deleting this game.": "error.gameInUse",
  "Launch workspace not found.": "error.workspaceNotFound",
  "Launch workspace order is invalid.": "error.workspaceOrderInvalid",
  "Launch workspace layout is invalid.": "error.workspaceTemplateInvalid",
  "Launch workspace can contain at most 9 slots.": "error.workspaceTooManySlots",
  "A role can only appear once in a launch workspace.": "error.workspaceRoleDuplicate",
  "Launch workspace slot rectangle is invalid.": "error.workspaceRectInvalid",
  "A launch workspace with this name already exists.": "error.workspaceNameDuplicate",
  "Macro not found.": "error.macroNotFound",
  "Macro role assignment is invalid.": "error.macroRoleIdInvalid",
  "Macro shortcut key is invalid.": "error.macroShortcutInvalid",
  "A shortcut with selected source roles requires at least one role.": "error.macroShortcutSourceRequired",
  "A hold macro requires a shortcut.": "error.macroHoldShortcutRequired",
  [`Macro interval must be between 0 and ${MACRO_DELAY_MAX_MS} ms.`]: "error.macroIntervalInvalid",
  "Macro must contain at least one step.": "error.macroStepsRequired",
  "Macro can contain at most 100 steps.": "error.macroStepsTooMany",
  "Macro key step is invalid.": "error.macroKeyStepInvalid",
  "Macro call mode is invalid.": "error.macroCallModeInvalid",
  "Macro key action is invalid.": "error.macroKeyActionInvalid",
  [`Macro key hold duration must be between ${MACRO_KEY_HOLD_DURATION_MIN_MS} and ${MACRO_DELAY_MAX_MS} ms.`]: "error.macroKeyDurationInvalid",
  "Macro key hold duration is only valid for timed holds.": "error.macroKeyDurationUnexpected",
  "Macro key modifiers are invalid.": "error.macroKeyModifiersInvalid",
  "Primary cannot be combined with Ctrl or Meta.": "error.macroKeyPrimaryConflict",
  "A key combination requires a non-modifier main key.": "error.macroKeyCombinationInvalid",
  "Macro click anchor is invalid.": "error.macroClickAnchorInvalid",
  "Macro click offset must be between -100 and 100.": "error.macroClickPercentInvalid",
  // Core reports pixel offsets with the generic MACRO_STEP_INVALID code.
  "Macro click offset must be a safe pixel integer.": "error.macroClickPxInvalid",
  [`Macro delay must be between 0 and ${MACRO_DELAY_MAX_MS} ms.`]: "error.macroDelayInvalid",
  "Macro step target is invalid.": "error.macroStepTargetInvalid",
  "Cancelled because a called macro was stopped.": "error.macroChildStopped",
  "Macro stopped because input delivery to this role could not be confirmed.":
    "error.macroInputUnconfirmedStopped",
  "Macro stopped because the role page failed or closed unexpectedly.": "error.macroRolePageStopped",
  "There is no deletion left to undo.": "error.deletionUndoUnavailable",
  "The game used by the deleted role no longer exists.": "error.deletionUndoGameMissing",
  "Imported macro dependencies are invalid.": "error.portableMacroDependencyInvalid",
  "Portable import session expired. Choose the JSON file again.": "error.portableImportExpired",
  "Resolve every ambiguous macro before importing.": "error.portableImportConflictUnresolved",
  "Stop affected macros before importing.": "error.portableImportBusy",
  "Portable import conflict resolution is invalid.": "error.portableImportResolutionInvalid",
  "Select at least one available data category.": "error.portableSelectionEmpty",
  "Unable to create a unique imported name.": "error.portableNameConflict",
  "Multiple roles share a name in the same game. Rename or remove duplicates before importing.":
    "error.portableRoleNameConflict",
  "Macro is already running for this role.": "error.macroAlreadyRunning",
  // Core's runtime start guard reports the same refusal in lowercase.
  "macro is already running for this role": "error.macroAlreadyRunning",
  "A role assigned to this macro is stopping and cannot accept new input.":
    "error.macroRoleStopping",
  "A role assigned to this macro is navigating and cannot accept automatic input yet.":
    "error.macroRoleInputFenced",
  "A role assigned to this macro is recovering automatic input.":
    "error.macroRoleInputRecovering",
  "A role assigned to this macro must be restarted before it can accept automatic input.":
    "error.macroRoleInputRestartRequired",
  "Enable this macro before running it.": "error.macroDisabled",
  "Macro shortcut conflicts with another macro for an overlapping source role.": "error.macroShortcutConflict",
  "This macro is not assigned to the current role.": "error.macroNotAssigned",
  "Launch at least one assigned role before running a macro.": "error.macroNoRunnableRoles",
  "Assign a role to this macro and every called macro before running it.":
    "error.macroUnassignedWorkflow",
  "Unable to start the hidden Rion Studio browser helper.": "error.hiddenBrowserHelperUnavailable",
  "Rion Studio could not verify that the native game page stopped. The tab remains closed; restart Rion Studio before reopening this role.":
    "error.surfaceReleaseUnverified",
  "Rion Studio still cannot verify that the native game page stopped. Keep this tab closed and restart Rion Studio before reopening the role.":
    "error.surfaceReleaseUnverified",
  "Unable to load the game page. Check the operating-system network settings or game accelerator mode.":
    "error.gamePageLoadFailed",
};

export function createTranslator(
  _language: Language,
  translations: TranslationDictionary = fallbackTranslations
): Translator {
  return (key) => translations[key] ?? fallbackTranslations[key] ?? key;
}

export function getLoadedTranslations(language: Language): TranslationDictionary | undefined {
  return loadedTranslations[language];
}

export async function loadTranslations(language: Language): Promise<TranslationDictionary> {
  const cachedTranslations = getLoadedTranslations(language);
  if (cachedTranslations) {
    return cachedTranslations;
  }

  const translations = await translationLoaders[language]();
  loadedTranslations[language] = translations;
  return translations;
}

function detectSystemLanguage(): Language {
  if (typeof navigator === "undefined") {
    return "en";
  }

  const locales = navigator.languages.length > 0 ? navigator.languages : [navigator.language];
  return resolvePreferredLanguage(locales);
}

export function resolvePreferredLanguage(locales: readonly string[]): Language {
  for (const locale of locales) {
    if (isTraditionalChineseLocale(locale)) {
      return "zh-TW";
    }

    if (isSimplifiedChineseLocale(locale)) {
      return "zh-CN";
    }

    if (isJapaneseLocale(locale)) {
      return "ja";
    }

    if (isEnglishLocale(locale)) {
      return "en";
    }
  }

  return "en";
}

export function readStoredLanguage(storageKey: string): Language {
  const storedLanguage = localStorage.getItem(storageKey);
  return isLanguage(storedLanguage) ? storedLanguage : detectSystemLanguage();
}

function isLanguage(value: string | null): value is Language {
  return value !== null && languages.includes(value as Language);
}

export function localizeErrorMessage(message: string, language: Language): string {
  return translateErrorMessage(
    message,
    createTranslator(language, getLoadedTranslations(language) ?? fallbackTranslations)
  );
}

/** Localizes a known Core/bridge message with an existing translator; unknown text is kept. */
export function translateErrorMessage(message: string, t: Translator): string {
  const normalizedMessage = normalizeIpcErrorMessage(message);
  const alreadyRunningMatch = /^Already running in another game window: (.+)\.$/.exec(normalizedMessage);
  if (alreadyRunningMatch) {
    return t("error.rolesAlreadyRunning").replace("{names}", () => alreadyRunningMatch[1]);
  }

  const dynamicMacroErrors: Array<[RegExp, TranslationKey, string]> = [
    [/^Macro is used by: (.+)\.$/, "error.macroInUse", "{names}"],
    [/^Macro dependency cycle: (.+)\.$/, "error.macroDependencyCycleNames", "{names}"],
    [/^Called macro "(.+)" is already running\.$/, "error.macroChildAlreadyRunning", "{name}"]
  ];
  for (const [pattern, key, placeholder] of dynamicMacroErrors) {
    const match = pattern.exec(normalizedMessage);
    if (match) {
      // A function replacement keeps user-chosen names such as "$&" literal.
      return t(key).replace(placeholder, () => match[1]);
    }
  }

  const key = knownErrorMessages[normalizedMessage];
  return key ? t(key) : normalizedMessage;
}

function normalizeIpcErrorMessage(message: string): string {
  const wrappedMessageMatch = /^Error invoking remote method '[^']+':\s*([\s\S]+)$/.exec(message);
  if (!wrappedMessageMatch) {
    return message;
  }

  return wrappedMessageMatch[1].replace(/^(?:[A-Za-z_$][\w$]*Error|Error):\s*/, "");
}

function isTraditionalChineseLocale(locale: string): boolean {
  const normalized = locale.toLowerCase();

  return (
    normalized === "zh-hant" ||
    normalized.startsWith("zh-hant-") ||
    normalized === "zh-tw" ||
    normalized.startsWith("zh-tw-") ||
    normalized === "zh-hk" ||
    normalized.startsWith("zh-hk-") ||
    normalized === "zh-mo" ||
    normalized.startsWith("zh-mo-")
  );
}

function isSimplifiedChineseLocale(locale: string): boolean {
  const normalized = locale.toLowerCase();

  return (
    normalized === "zh" ||
    normalized === "zh-hans" ||
    normalized.startsWith("zh-hans-") ||
    normalized === "zh-cn" ||
    normalized.startsWith("zh-cn-") ||
    normalized === "zh-sg" ||
    normalized.startsWith("zh-sg-")
  );
}

function isJapaneseLocale(locale: string): boolean {
  const normalized = locale.toLowerCase();

  return normalized === "ja" || normalized.startsWith("ja-");
}

function isEnglishLocale(locale: string): boolean {
  const normalized = locale.toLowerCase();

  return normalized === "en" || normalized.startsWith("en-");
}
