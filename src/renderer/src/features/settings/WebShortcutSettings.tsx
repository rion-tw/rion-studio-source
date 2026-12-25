import { Plus, X } from "lucide-react";
import { type FormEvent, type JSX, useState } from "react";

import type { WebShortcutRecord } from "../../../../shared/generated";
import { resolveWorkspaceWebAddress } from "../../../../shared/workspaceWebAddress";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { SettingsRow } from "../../components/ui/patterns";
import type { TranslationKey, Translator } from "../../i18n";

interface WebShortcutSettingsProps {
  disabled: boolean;
  shortcuts: readonly WebShortcutRecord[];
  t: Translator;
  onChange: (shortcuts: WebShortcutRecord[]) => Promise<boolean>;
}

/** An address without a scheme is accepted; a search phrase is not a website. */
function websiteAddress(value: string): string | null {
  const input = value.trim();
  if (/\s/u.test(input) || !/[.:]|^localhost/iu.test(input)) return null;
  const url = resolveWorkspaceWebAddress(input);
  return url?.startsWith("https://www.google.com/search?") && !/google\./iu.test(input) ? null : url;
}

export function WebShortcutSettings({
  disabled,
  shortcuts,
  t,
  onChange
}: WebShortcutSettingsProps): JSX.Element {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [problem, setProblem] = useState<TranslationKey | null>(null);

  async function add(event: FormEvent): Promise<void> {
    event.preventDefault();
    const url = websiteAddress(address);
    if (!name.trim() || !url) {
      setProblem("settings.webSitesInvalid");
    } else if (shortcuts.some((shortcut) => shortcut.url === url)) {
      setProblem("settings.webSitesDuplicate");
    } else if (await onChange([...shortcuts, { name: name.trim(), url }])) {
      setName("");
      setAddress("");
      setProblem(null);
    }
  }

  return (
    <>
      <SettingsRow
        title={t("settings.webSitesAdd")}
        description={
          <span role={problem ? "alert" : undefined} className={problem ? "text-destructive" : undefined}>
            {t(problem ?? "settings.webSitesDescription")}
          </span>
        }
        control={
          <form className="flex items-center gap-2" noValidate onSubmit={(event) => void add(event)}>
            <Input
              aria-label={t("settings.webSitesName")}
              className="w-32"
              disabled={disabled}
              maxLength={60}
              placeholder={t("settings.webSitesName")}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <Input
              aria-label={t("settings.webSitesAddress")}
              className="w-48"
              disabled={disabled}
              inputMode="url"
              maxLength={2_048}
              placeholder="https://"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
            />
            <Button type="submit" variant="outline" disabled={disabled}>
              <Plus size={14} />
              {t("settings.webSitesSave")}
            </Button>
          </form>
        }
      />
      {shortcuts.map((shortcut) => (
        <SettingsRow
          key={shortcut.url}
          title={shortcut.name}
          description={<span className="block truncate" title={shortcut.url}>{shortcut.url}</span>}
          control={
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={t("settings.webSitesRemove").replace("{name}", () => shortcut.name)}
              disabled={disabled}
              onClick={() => void onChange(shortcuts.filter(({ url }) => url !== shortcut.url))}
            >
              <X size={14} />
            </Button>
          }
        />
      ))}
    </>
  );
}
