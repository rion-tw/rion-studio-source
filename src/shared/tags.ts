/** Mirrors Core's `normalize_tags` limits. */
export const MAX_TAGS = 12;
export const MAX_TAG_LENGTH = 24;

interface Tagged {
  tags?: readonly string[];
}

export function normalizeTag(value: string): string {
  return [...value.replace(/\s+/gu, " ").trim()].slice(0, MAX_TAG_LENGTH).join("").trim();
}

export function sameTag(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

export function addTag(tags: readonly string[], value: string): string[] {
  const tag = normalizeTag(value);
  return !tag || tags.length >= MAX_TAGS || tags.some((current) => sameTag(current, tag))
    ? [...tags]
    : [...tags, tag];
}

export function hasTag(item: Tagged, tag: string): boolean {
  return (item.tags ?? []).some((current) => sameTag(current, tag));
}

/** Every tag in use, once, in a stable readable order. */
export function collectTags(items: readonly Tagged[]): string[] {
  const byKey = new Map<string, string>();
  for (const tag of items.flatMap((item) => item.tags ?? [])) {
    if (!byKey.has(tag.toLowerCase())) byKey.set(tag.toLowerCase(), tag);
  }
  return [...byKey.values()].sort((left, right) =>
    left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" }));
}
