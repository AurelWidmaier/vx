import { join, videoDir } from "@tauri-apps/api/path";
import { save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { CircleCheck, FolderOpen, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { sequenceDuration } from "../editor/commands/timeline";
import {
  cancelExport,
  resetExport,
  startExport,
  useExport,
  type ExportQuality,
} from "../editor/export";
import { selectRootSequence, useEditor } from "../editor/store";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ProgressBar } from "../ui/Feedback";
import { formatDuration, formatFrameRate } from "../ui/format";
import { PropertyRow } from "../ui/PropertyRow";
import { Select } from "../ui/Select";

const QUALITIES: ExportQuality[] = ["high", "standard", "small"];

/** Export-Dialog: Ziel, Qualität, Zusammenfassung; danach Fortschritt, Abbruch, Ergebnis. */
export function ExportDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const sequence = useEditor(selectRootSequence);
  const projectName = useEditor((s) => s.project.name);
  const status = useExport();
  const [quality, setQuality] = useState<ExportQuality>("high");
  const { width, height, frameRate } = sequence.format;
  const duration = sequenceDuration(sequence);

  const choosePathAndExport = async () => {
    const defaultPath = await join(await videoDir(), `${projectName}.mp4`);
    const path = await save({
      defaultPath,
      filters: [{ name: "MP4", extensions: ["mp4"] }],
    });
    if (path) void startExport(path, quality);
  };

  const close = () => {
    resetExport();
    onClose();
  };

  const running = status.state === "running";

  return (
    <Dialog
      title={t("export.title")}
      onClose={running ? undefined : close}
      footer={
        running ? (
          <Button onClick={cancelExport}>{t("file.cancel")}</Button>
        ) : status.state === "done" ? (
          <>
            <Button icon={FolderOpen} onClick={() => void revealItemInDir(status.path)}>
              {t("export.reveal")}
            </Button>
            <Button variant="primary" onClick={close} data-autofocus>
              {t("export.close")}
            </Button>
          </>
        ) : (
          <Button
            variant="primary"
            disabled={duration === 0}
            onClick={() => void choosePathAndExport()}
            data-autofocus
          >
            {t("export.start")}
          </Button>
        )
      }
    >
      <PropertyRow label={t("export.format")}>
        <span>
          {width} × {height} · {formatFrameRate(frameRate, i18n.language)} · H.264 / AAC
        </span>
      </PropertyRow>
      <PropertyRow label={t("export.duration")}>
        <span>{formatDuration(duration)}</span>
      </PropertyRow>
      <PropertyRow label={t("export.quality")} htmlFor="export-quality">
        <Select
          id="export-quality"
          value={quality}
          disabled={running}
          onChange={setQuality}
          options={QUALITIES.map((q) => ({ value: q, label: t(`export.q.${q}`) }))}
        />
      </PropertyRow>

      {running && (
        <div className="export-progress">
          <ProgressBar
            ariaLabel={t("export.title")}
            value={status.progress > 0 ? status.progress : undefined}
          />
          <div className="export-progress__text">
            <span>{Math.round(status.progress * 100)} %</span>
            <span>
              {status.remaining !== null
                ? t("export.remaining", {
                    time: formatDuration(status.remaining * 705_600_000),
                  })
                : t("export.preparing")}
            </span>
          </div>
        </div>
      )}
      {status.state === "done" && (
        <div className="export-result export-result--ok">
          <CircleCheck size={18} />
          <div>
            <div>{t("export.done", { seconds: status.seconds.toFixed(1) })}</div>
            <code>{status.path}</code>
          </div>
        </div>
      )}
      {status.state === "error" && (
        <div className="export-result export-result--error">
          <TriangleAlert size={18} />
          <div>
            <div>{t("export.failed")}</div>
            <div>{t("export.failedHint")}</div>
            <code>{status.message}</code>
          </div>
        </div>
      )}
    </Dialog>
  );
}
