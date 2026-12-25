import { Loader2, RotateCcw, TriangleAlert } from "lucide-react";
import type { JSX } from "react";

import { getRolePageIssue } from "../app/rolePageIssue";
import type { Role, RoleStatus } from "../../../shared/types";
import type { Translator } from "../i18n";
import { Button } from "./ui/button";
import { Surface } from "./ui/patterns";

interface RolePageIssueBannerProps {
  busyRoleIds: ReadonlySet<string>;
  onRestart: (roleId: string) => void;
  roles: readonly Role[];
  statuses: readonly RoleStatus[];
  t: Translator;
}

/** Follows Core's Role status: an entry leaves as soon as its page recovers. */
export function RolePageIssueBanner({
  busyRoleIds,
  onRestart,
  roles,
  statuses,
  t
}: RolePageIssueBannerProps): JSX.Element | null {
  const statusByRole = new Map(statuses.map((status) => [status.roleId, status]));
  const affected = roles.flatMap((role) => {
    const issue = getRolePageIssue(statusByRole.get(role.id));
    return issue ? [{ issue, role }] : [];
  });
  if (affected.length === 0) return null;

  return (
    <Surface className="pointer-events-auto border-destructive/30 p-4 shadow-xl" role="alert" variant="strong" data-role-page-issues>
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-destructive/12 text-destructive">
          <TriangleAlert size={16} />
        </div>
        <div className="grid min-w-0 flex-1 gap-3">
          <div>
            <p className="text-body font-semibold text-foreground">{t("rolePageIssue.title")}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("rolePageIssue.description")}</p>
          </div>
          <ul className="grid max-h-64 gap-2 overflow-auto">
            {affected.map(({ issue, role }) => {
              const isBusy = busyRoleIds.has(role.id);
              return (
                <li key={role.id} className="flex min-w-0 items-center gap-2" data-role-page-issue={role.id}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-control font-semibold">{role.name}</p>
                    <p className="text-caption text-muted-foreground">
                      {t(issue === "crashed" ? "rolePageIssue.crashed" : "rolePageIssue.unresponsive")}
                    </p>
                  </div>
                  <Button type="button" size="sm" disabled={isBusy} onClick={() => onRestart(role.id)}>
                    {isBusy ? <Loader2 className="spin" size={14} /> : <RotateCcw size={14} />}
                    {t("role.restart")}
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </Surface>
  );
}
