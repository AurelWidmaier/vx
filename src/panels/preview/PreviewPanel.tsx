import { Maximize, Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "../../ui/IconButton";

// Platzhalter bis zum Projektmodell (Aufgabe 6+): 9:16 als Standardformat.
const ASPECT = { width: 9, height: 16, label: "9:16" };

export function PreviewPanel() {
  const { t } = useTranslation();
  return (
    <div className="preview">
      <div className="preview__stage">
        <div
          className="preview__canvas"
          style={{ aspectRatio: `${ASPECT.width} / ${ASPECT.height}` }}
        />
      </div>
      <footer className="preview__controls">
        <span className="timecode">
          <span className="timecode__current">00:00:00:00</span>
          <span className="timecode__total"> / 00:00:00:00</span>
        </span>
        <IconButton icon={Play} label={t("preview.play")} disabled className="preview__play" />
        <span className="preview__right">
          <span className="chip" title={t("preview.aspect")}>
            {ASPECT.label}
          </span>
          <IconButton icon={Maximize} label={t("preview.fullscreen")} disabled />
        </span>
      </footer>
    </div>
  );
}
