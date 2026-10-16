import { Maximize, Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCore } from "../../engine/useCore";
import { IconButton } from "../../ui/IconButton";

// Platzhalter, bis Store und Projekt existieren (Aufgabe 9/10): 9:16, 30 fps, leere Sequenz.
const ASPECT = { width: 9, height: 16, label: "9:16" };
const FRAME_RATE = { num: 30, den: 1 };
const PLAYHEAD = 0;
const DURATION = 0;

const PENDING_TIMECODE = "--:--:--:--";

export function PreviewPanel() {
  const { t } = useTranslation();
  const core = useCore();
  // Timecodes kommen aus vx-core (WASM), damit sie bildgenau zum Export passen.
  const timecode = (flicks: number) =>
    core ? core.timecodeAt(flicks, FRAME_RATE.num, FRAME_RATE.den, false) : PENDING_TIMECODE;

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
          <span className="timecode__current">{timecode(PLAYHEAD)}</span>
          <span className="timecode__total"> / {timecode(DURATION)}</span>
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
