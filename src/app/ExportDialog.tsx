import { join, videoDir } from "@tauri-apps/api/path";
import { save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { CircleCheck, FolderOpen, TriangleAlert, X } from "lucide-react";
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
import { formatDuration, formatFrameRate } from "../ui/format";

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
  const remaining = running ? status.remaining : null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={t("export.title")}>
      <div className="modal">
        <header className="modal__header">
          <span>{t("export.title")}</span>
          {!running && (
            <button
              type="button"
              className="icon-button"
              onClick={close}
              aria-label={t("file.cancel")}
            >
              <X size={16} />
            </button>
          )}
        </header>

        <dl className="property-list">
          <div className="property-list__row">
            <dt>{t("export.format")}</dt>
            <dd>
              {width} × {height} · {formatFrameRate(frameRate, i18n.language)} · H.264 / AAC
            </dd>
          </div>
          <div className="property-list__row">
            <dt>{t("export.duration")}</dt>
            <dd>{formatDuration(duration)}</dd>
          </div>
          <div className="property-list__row">
            <dt>
              <label htmlFor="export-quality">{t("export.quality")}</label>
            </dt>
            <dd>
              <select
                id="export-quality"
                className="select"
                value={quality}
                disabled={running}
                onChange={(e) => setQuality(e.target.value as ExportQuality)}
              >
                {QUALITIES.map((q) => (
                  <option key={q} value={q}>
                    {t(`export.q.${q}`)}
                  </option>
                ))}
              </select>
            </dd>
          </div>
        </dl>

        {running && (
          <div className="export-progress">
            <div className="export-progress__bar">
              <div style={{ width: `${Math.round(status.progress * 100)}%` }} />
            </div>
            <div className="export-progress__text">
              <span>{Math.round(status.progress * 100)} %</span>
              <span>
                {remaining !== null
                  ? t("export.remaining", { time: formatDuration(remaining * 705_600_000) })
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
              <code>{status.message}</code>
            </div>
          </div>
        )}

        <footer className="modal__footer">
          {running ? (
            <button type="button" className="button button--secondary" onClick={cancelExport}>
              {t("file.cancel")}
            </button>
          ) : status.state === "done" ? (
            <>
              <button
                type="button"
                className="button button--secondary"
                onClick={() => void revealItemInDir(status.path)}
              >
                <FolderOpen size={14} />
                {t("export.reveal")}
              </button>
              <button type="button" className="button button--primary" onClick={close}>
                {t("export.close")}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="button button--primary"
              disabled={duration === 0}
              onClick={() => void choosePathAndExport()}
            >
              {t("export.start")}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
