import { X } from "lucide-react";
import { type JSX, type KeyboardEvent, useId, useState } from "react";

import { addTag, collectTags, MAX_TAG_LENGTH, MAX_TAGS, sameTag } from "../../../shared/tags";
import type { Translator } from "../i18n";
import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";
import { Input } from "./ui/input";
import { FormField } from "./ui/patterns";

interface TagFieldProps {
  description: string;
  disabled: boolean;
  id: string;
  onChange: (tags: string[]) => void;
  suggestions: readonly string[];
  t: Translator;
  tags: readonly string[];
}

export function TagField({
  description,
  disabled,
  id,
  onChange,
  suggestions,
  t,
  tags
}: TagFieldProps): JSX.Element {
  const listId = useId();
  const [draft, setDraft] = useState("");
  const isFull = tags.length >= MAX_TAGS;

  function commit(value = draft): void {
    setDraft("");
    const next = addTag(tags, value);
    if (next.length !== tags.length) onChange(next);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" || event.key === ",") {
      // Enter would otherwise submit the whole editor.
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && draft === "" && tags.length > 0) {
      onChange(tags.slice(0, -1));
    }
  }

  return (
    <FormField htmlFor={id} label={t("tags.label")} description={description}>
      <div className="grid gap-2">
        {tags.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5" aria-label={t("tags.label")}>
            {tags.map((tag) => (
              <li key={tag.toLowerCase()} className="max-w-full">
                <Badge variant="outline" className="gap-1 pr-1">
                  <span className="truncate">{tag}</span>
                  <button
                    type="button"
                    className="rounded-full p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-45"
                    aria-label={t("tags.remove").replace("{tag}", () => tag)}
                    disabled={disabled}
                    onClick={() => onChange(tags.filter((current) => current !== tag))}
                  >
                    <X aria-hidden="true" size={10} />
                  </button>
                </Badge>
              </li>
            ))}
          </ul>
        ) : null}
        <Input
          id={id}
          autoComplete="off"
          disabled={disabled || isFull}
          list={listId}
          maxLength={MAX_TAG_LENGTH}
          placeholder={isFull
            ? t("tags.limit").replace("{count}", String(MAX_TAGS))
            : t("tags.placeholder")}
          value={draft}
          onBlur={() => commit()}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
        />
        <datalist id={listId}>
          {suggestions
            .filter((suggestion) => !tags.some((tag) => sameTag(tag, suggestion)))
            .map((suggestion) => <option key={suggestion} value={suggestion} />)}
        </datalist>
      </div>
    </FormField>
  );
}

/** Toggle chips that narrow a list to one tag; renders nothing without tags. */
export function TagFilter({
  items,
  onChange,
  t,
  value
}: {
  items: ReadonlyArray<{ tags?: readonly string[] }>;
  onChange: (tag: string) => void;
  t: Translator;
  value: string;
}): JSX.Element | null {
  const tags = collectTags(items);
  if (tags.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5" role="group" aria-label={t("tags.filter")}>
      {tags.map((tag) => {
        const isActive = value !== "" && sameTag(tag, value);
        return (
          <button
            key={tag.toLowerCase()}
            type="button"
            aria-pressed={isActive}
            className={cn(
              "glass-control h-5 max-w-40 truncate rounded-full border px-2 text-caption leading-none text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
              isActive && "border-activity/40 bg-activity/12 text-activity hover:text-activity"
            )}
            data-tag-filter={tag}
            onClick={() => onChange(isActive ? "" : tag)}
          >
            {tag}
          </button>
        );
      })}
    </div>
  );
}
