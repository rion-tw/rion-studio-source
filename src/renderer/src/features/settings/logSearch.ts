import type { LogEntry } from "../../../../shared/types";

// Core matches a log search as one quoted SQLite FTS5 phrase over the entry's
// JSON, using FTS5's default unicode61 tokenizer: tokens are runs of letters,
// numbers, and private-use characters; matching is case-insensitive, folds a
// single diacritic from Latin letters, and has no prefix or substring matching.
// Live rows must use the same rule so they match what a refresh would query.
const TOKEN_PATTERN = /[\p{L}\p{N}\p{Co}]+/gu;
const COMBINING_DIACRITIC = /^[̀-ͯ]$/u;

function isLatinDiacriticRange(codePoint: number): boolean {
  return (codePoint >= 0x00c0 && codePoint <= 0x024f) ||
    (codePoint >= 0x1e00 && codePoint <= 0x1eff);
}

function foldCharacter(character: string): string {
  if (!isLatinDiacriticRange(character.codePointAt(0) ?? 0)) return character;
  const [base, mark, ...rest] = character.normalize("NFD");
  // unicode61's default remove_diacritics=1 leaves multi-diacritic letters.
  return mark !== undefined && rest.length === 0 && COMBINING_DIACRITIC.test(mark) ? base : character;
}

function tokenizeLogSearchText(text: string): string[] {
  return Array.from(text.matchAll(TOKEN_PATTERN), ([token]) =>
    Array.from(token.toLowerCase(), foldCharacter).join("")
  );
}

function containsPhrase(tokens: readonly string[], phrase: readonly string[]): boolean {
  for (let start = 0; start + phrase.length <= tokens.length; start += 1) {
    if (phrase.every((token, offset) => tokens[start + offset] === token)) return true;
  }
  return false;
}

/** Returns whether a live entry matches the trimmed search the way Core's query would. */
export function matchesLogSearch(entry: LogEntry, search: string): boolean {
  const query = search.trim();
  if (!query) return true;
  const phrase = tokenizeLogSearchText(query);
  // FTS5 matches no rows for a phrase without tokens, such as "...".
  return phrase.length > 0 && containsPhrase(tokenizeLogSearchText(JSON.stringify(entry)), phrase);
}
