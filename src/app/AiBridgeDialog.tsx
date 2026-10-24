import { Copy, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { aiIpc, claudeAddCommand, type BridgeStatus } from "../ipc/ai";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { InfoTip } from "../ui/InfoTip";
import { Switch } from "../ui/Switch";
import { toast } from "../ui/toast-store";

/** „Claude verbinden“: Brücke ein/aus, Zeile zum Kopieren, neuer Schlüssel. */
export function AiBridgeDialog({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<BridgeStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void aiIpc.status().then(setStatus);
  }, []);

  const update = async (action: () => Promise<BridgeStatus>) => {
    setBusy(true);
    try {
      setStatus(await action());
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!status) return;
    await navigator.clipboard.writeText(claudeAddCommand(status));
    toast({ kind: "success", title: t("ai.copied") });
  };

  return (
    <Dialog
      title={t("ai.title")}
      onClose={onClose}
      width={560}
      footer={<Button onClick={onClose}>{t("ui.close")}</Button>}
    >
      <div className="ai-bridge">
        <div className="ai-bridge__row">
          <Switch
            label={t("ai.enabled")}
            checked={status?.enabled ?? false}
            disabled={!status || busy}
            onChange={(on) => void update(() => aiIpc.setEnabled(on))}
          />
          <InfoTip text={t("ai.info")} />
          <span className="ai-bridge__state">
            {status?.error ?? (status?.running ? t("ai.running", { port: status.port }) : "")}
          </span>
        </div>
        {status && (
          <>
            <code className="ai-bridge__command">{claudeAddCommand(status)}</code>
            <div className="ai-bridge__row">
              <Button onClick={() => void copy()}>
                <Copy size={14} strokeWidth={2} />
                {t("ai.copy")}
              </Button>
              <Button disabled={busy} onClick={() => void update(aiIpc.newToken)}>
                <RefreshCw size={14} strokeWidth={2} />
                {t("ai.newToken")}
              </Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
