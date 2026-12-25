import { Check, Copy, Download } from "lucide-react";
import { type JSX, useMemo, useRef, useState } from "react";

import { AppDialog } from "../../components/AppDialog";
import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import type { Translator } from "../../i18n";
import type { Macro } from "../../../../shared/types";
import { createMacroShareCode, parseMacroShareCode, type SharedMacroBundle } from "./macroShare";
import { formatMacroRepeat, formatMacroStep } from "./macroUtils";

export function MacroShareDialog({
  macro,
  macros,
  onClose,
  t
}: {
  macro: Macro | null;
  macros: readonly Macro[];
  onClose: () => void;
  t: Translator;
}): JSX.Element {
  const codeRef = useRef<HTMLTextAreaElement>(null);
  const [copiedMacroId, setCopiedMacroId] = useState<string | null>(null);
  const code = useMemo(() => macro ? createMacroShareCode(macro, macros) : "", [macro, macros]);

  function handleCopy(): void {
    // The app session grants no clipboard permission; copying the user's own
    // visible selection from their click needs none.
    codeRef.current?.select();
    if (document.execCommand("copy")) setCopiedMacroId(macro?.id ?? null);
  }

  return (
    <AppDialog
      isOpen={macro !== null}
      title={t("macroShare.title").replace("{name}", () => macro?.name ?? "")}
      description={t("macroShare.description")}
      onClose={onClose}
      footer={(
        <>
          <Button type="button" variant="outline" onClick={onClose}>{t("macroShare.close")}</Button>
          <Button type="button" onClick={handleCopy}>
            {copiedMacroId === macro?.id ? <Check size={14} /> : <Copy size={14} />}
            {t(copiedMacroId === macro?.id ? "macroShare.copied" : "macroShare.copy")}
          </Button>
        </>
      )}
    >
      <Textarea
        ref={codeRef}
        readOnly
        aria-label={t("macroShare.code")}
        className="min-h-28 break-all font-mono text-caption"
        rows={5}
        value={code}
      />
    </AppDialog>
  );
}

export function MacroShareImportDialog({
  isBusy,
  isOpen,
  onClose,
  onImport,
  t
}: {
  isBusy: boolean;
  isOpen: boolean;
  onClose: () => void;
  onImport: (bundle: SharedMacroBundle) => Promise<boolean>;
  t: Translator;
}): JSX.Element {
  return (
    <AppDialog
      isOpen={isOpen}
      title={t("macroShare.import.title")}
      description={t("macroShare.import.description")}
      onClose={onClose}
    >
      <MacroShareImportForm isBusy={isBusy} t={t} onClose={onClose} onImport={onImport} />
    </AppDialog>
  );
}

function MacroShareImportForm({
  isBusy,
  onClose,
  onImport,
  t
}: {
  isBusy: boolean;
  onClose: () => void;
  onImport: (bundle: SharedMacroBundle) => Promise<boolean>;
  t: Translator;
}): JSX.Element {
  const [code, setCode] = useState("");
  const bundle = useMemo(() => parseMacroShareCode(code), [code]);
  const nameByIndex = new Map((bundle?.macros ?? []).map((macro, index) => [String(index), macro.name]));

  async function handleImport(): Promise<void> {
    if (bundle && await onImport(bundle)) onClose();
  }

  return (
    <>
      <Textarea
        autoFocus
        aria-label={t("macroShare.code")}
        className="min-h-24 break-all font-mono text-caption"
        placeholder={t("macroShare.import.placeholder")}
        rows={4}
        value={code}
        onChange={(event) => setCode(event.target.value)}
      />
      {bundle ? (
        <ul className="glass-control grid max-h-60 gap-2 overflow-auto rounded-sm p-3" data-macro-share-preview>
          {bundle.macros.map((macro, index) => (
            <li key={index} className="grid gap-0.5">
              <span className="text-control font-semibold text-foreground">{macro.name}</span>
              <span className="text-caption text-muted-foreground">{formatMacroRepeat(macro.repeat, t)}</span>
              <span className="break-words text-caption text-muted-foreground">
                {macro.steps.map((step) => formatMacroStep(step, t, nameByIndex)).join(" → ")}
              </span>
            </li>
          ))}
        </ul>
      ) : code.trim() ? (
        <p className="text-caption font-semibold text-destructive">{t("macroShare.import.invalid")}</p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>{t("macroForm.cancel")}</Button>
        <Button type="button" disabled={!bundle || isBusy} onClick={() => void handleImport()}>
          <Download size={14} />
          {t("macroShare.import.confirm")}
        </Button>
      </div>
    </>
  );
}
