import { Maximize, Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import { sequenceDuration } from "../../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../../editor/store";
import { useTransport } from "../../editor/transport";
import { useCore } from "../../engine/useCore";
import { formatAspect } from "../../ui/format";
import { IconButton } from "../../ui/IconButton";

const PENDING_TIMECODE = "--:--:--:--";

export function PreviewPanel() {
  const { t } = useTranslation();
  const core = useCore();
  const sequence = useEditor(selectRootSequence);
  const { width, height, frameRate } = sequence.format;
  const playhead = useTransport((s) => s.playhead);
  const duration = sequenceDuration(sequence);

  // Timecodes kommen aus vx-core (WASM), damit sie bildgenau zum Export passen.
  const timecode = (flicks: number) =>
    core ? core.timecodeAt(flicks, frameRate.num, frameRate.den, false) : PENDING_TIMECODE;

  return (
    <div className="preview">
      <div className="preview__stage">
        <div className="preview__canvas" style={{ aspectRatio: `${width} / ${height}` }} />
      </div>
      <footer className="preview__controls">
        <span className="timecode">
          <span className="timecode__current">{timecode(playhead)}</span>
          <span className="timecode__total"> / {timecode(duration)}</span>
        </span>
        <IconButton icon={Play} label={t("preview.play")} disabled className="preview__play" />
        <span className="preview__right">
          <span className="chip" title={t("preview.aspect")}>
            {formatAspect(width, height)}
          </span>
          <IconButton icon={Maximize} label={t("preview.fullscreen")} disabled />
        </span>
      </footer>
    </div>
  );
}
