import { ExternalLink, Settings2 } from "lucide-react";

import type { ExtensionPageRequest } from "../../../../shared/extensions";
import type { ExtensionPackageRecord, ExtensionRoleRecord } from "../../../../shared/generated";
import type { Role } from "../../../../shared/types";
import { Button } from "../../components/ui/button";
import { Surface } from "../../components/ui/patterns";
import type { Translator } from "../../i18n";
import { extensionRuntimeStatus } from "./extensionRuntimeStatus";

interface Props {
  packageRecord: ExtensionPackageRecord;
  roles: Role[];
  runtimeRoles: ExtensionRoleRecord[];
  onOpenPage: (roleId: string, page: ExtensionPageRequest["page"]) => void;
  t: Translator;
}

/** Every running role keeps its own extension data, so a page always opens for one role. */
export function ExtensionPagesSection({ packageRecord, roles, runtimeRoles, onOpenPage, t }: Props) {
  const { action = false, options = false } = packageRecord.pages ?? {};
  if (!action && !options) return null;
  const running = roles.filter(role => runtimeRoles.some(runtime =>
    runtime.roleId === role.id && extensionRuntimeStatus(runtime, packageRecord.id) === "loaded"));
  return <Surface className="grid gap-3 p-4" variant="inset" aria-label={t("extensions.pages")}>
    <div className="min-w-0">
      <h3 className="text-heading font-semibold">{t("extensions.pages")}</h3>
      <p className="mt-0.5 text-control text-muted-foreground">
        {t(running.length ? "extensions.pagesDescription" : "extensions.pagesNoRole")}
      </p>
    </div>
    {running.length > 0 && <ul className="grid gap-2">
      {running.map(role => <li className="flex min-w-0 items-center gap-2" data-extension-page-role={role.id} key={role.id}>
        <span className="min-w-0 flex-1 truncate text-control" title={role.name}>{role.name}</span>
        {action && <Button type="button" size="sm" variant="outline" onClick={() => onOpenPage(role.id, "action")}
          aria-label={`${t("extensions.openAction")}: ${role.name}`}>
          <ExternalLink aria-hidden="true" size={14} />{t("extensions.openAction")}
        </Button>}
        {options && <Button type="button" size="sm" variant="outline" onClick={() => onOpenPage(role.id, "options")}
          aria-label={`${t("extensions.openOptions")}: ${role.name}`}>
          <Settings2 aria-hidden="true" size={14} />{t("extensions.openOptions")}
        </Button>}
      </li>)}
    </ul>}
  </Surface>;
}
