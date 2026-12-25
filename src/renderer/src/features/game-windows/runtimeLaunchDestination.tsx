import { AppWindow, Plus, Save } from "lucide-react";
import type { JSX } from "react";

import type { Translator } from "../../i18n";
import type {
  EmbeddedRuntimeState,
  GameWindow,
  RuntimeLaunchDestination
} from "../../../../shared/types";
import type { MenuParts } from "./menuParts";
import {
  createRuntimeLaunchDestinationModel,
  type RuntimeLaunchSource
} from "./runtimeLaunchDestinationModel";

interface RuntimeLaunchDestinationMenuProps {
  disabled?: boolean;
  gameWindows: readonly GameWindow[];
  onSelect: (destination: RuntimeLaunchDestination) => void;
  parts: MenuParts;
  runtime: EmbeddedRuntimeState;
  source: RuntimeLaunchSource;
  t: Translator;
}

export function RuntimeLaunchDestinationSubmenu({
  disabled = false,
  gameWindows,
  onSelect,
  parts,
  runtime,
  source,
  t
}: RuntimeLaunchDestinationMenuProps): JSX.Element {
  const model = createRuntimeLaunchDestinationModel(gameWindows, runtime, source, t);
  return (
    <parts.Sub>
      <parts.SubTrigger disabled={disabled || Boolean(model.sourceOwnerWindowId)}>
        <AppWindow size={14} />
        <span>{t("launchDestination.openIn")}</span>
      </parts.SubTrigger>
      <parts.SubContent className="min-w-64">
        <parts.Item
          className="gap-2"
          onSelect={() => onSelect({ kind: "new-window" })}
        >
          <Plus className="shrink-0" size={14} />
          <DestinationText
            detail={t("launchDestination.newWindow.detail")}
            label={t("launchDestination.newWindow")}
          />
        </parts.Item>
        {model.live.length > 0 ? (
          <>
            <parts.Separator />
            <parts.Label>{t("launchDestination.liveWindows")}</parts.Label>
            {model.live.map((option) => (
              <parts.Item
                key={option.id}
                className="gap-2"
                disabled={option.disabled}
                onSelect={() => onSelect(option.destination)}
              >
                <AppWindow className="shrink-0" size={14} />
                <DestinationText detail={option.detail} label={option.label} />
              </parts.Item>
            ))}
          </>
        ) : null}
        {model.saved.length > 0 ? (
          <>
            <parts.Separator />
            <parts.Label>{t("launchDestination.savedWindows")}</parts.Label>
            {model.saved.map((option) => (
              <parts.Item
                key={option.id}
                className="gap-2"
                disabled={option.disabled}
                onSelect={() => onSelect(option.destination)}
              >
                <Save className="shrink-0" size={14} />
                <DestinationText detail={option.detail} label={option.label} />
              </parts.Item>
            ))}
          </>
        ) : null}
      </parts.SubContent>
    </parts.Sub>
  );
}

function DestinationText({ detail, label }: { detail: string; label: string }): JSX.Element {
  return (
    <span className="grid min-w-0 flex-1 gap-0.5">
      <span className="truncate font-medium">{label}</span>
      <span className="truncate text-micro text-muted-foreground">{detail}</span>
    </span>
  );
}
