import {
  Eye,
  Film,
  Lock,
  Magnet,
  MousePointer2,
  Redo2,
  Scissors,
  Trash,
  Undo2,
  Volume2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { selectRootSequence, useEditor } from "../../editor/store";
import { IconButton } from "../../ui/IconButton";

const RULER_SECONDS = Array.from({ length: 31 }, (_, i) => i);
const PX_PER_SECOND = 60;

function formatRuler(s: number) {
  return `00:${String(s).padStart(2, "0")}`;
}

export function TimelinePanel() {
  const { t } = useTranslation();
  // Video oben, Audio unten; innerhalb der Gruppen liegt die oberste Ebene oben (wie im Compositing).
  const tracks = useEditor(selectRootSequence).tracks;
  const ordered = [
    ...tracks.filter((tr) => tr.kind === "video").reverse(),
    ...tracks.filter((tr) => tr.kind === "audio"),
  ];
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const lastStep = useEditor((s) => s.history.past.at(-1)?.labelKey);
  const nextStep = useEditor((s) => s.history.future[0]?.labelKey);
  return (
    <div className="timeline">
      <div className="timeline__toolbar">
        <IconButton icon={MousePointer2} label={t("timeline.select")} active />
        <span className="toolbar-divider" />
        <IconButton
          icon={Undo2}
          label={lastStep ? t("timeline.undoWith", { action: t(lastStep) }) : t("timeline.undo")}
          disabled={!lastStep}
          onClick={undo}
        />
        <IconButton
          icon={Redo2}
          label={nextStep ? t("timeline.redoWith", { action: t(nextStep) }) : t("timeline.redo")}
          disabled={!nextStep}
          onClick={redo}
        />
        <IconButton icon={Scissors} label={t("timeline.split")} disabled />
        <IconButton icon={Trash} label={t("timeline.delete")} disabled />
        <span className="toolbar-spacer" />
        <IconButton icon={Magnet} label={t("timeline.magnet")} active />
        <IconButton icon={ZoomOut} label={t("timeline.zoomOut")} disabled />
        <IconButton icon={ZoomIn} label={t("timeline.zoomIn")} disabled />
      </div>
      <div className="timeline__body">
        <div className="timeline__headers">
          <div className="timeline__ruler-spacer" />
          {ordered.map((track) => (
            <div key={track.id} className={`track-header track-header--${track.kind}`}>
              <span className="track-header__name">{track.name}</span>
              <IconButton icon={Lock} label={t("timeline.lock")} />
              {track.kind === "video" ? (
                <IconButton icon={Eye} label={t("timeline.visible")} />
              ) : (
                <IconButton icon={Volume2} label={t("timeline.mute")} />
              )}
            </div>
          ))}
        </div>
        <div className="timeline__scroll">
          <div
            className="timeline__content"
            style={{ width: RULER_SECONDS.length * PX_PER_SECOND }}
          >
            <div className="ruler">
              {RULER_SECONDS.map((s) => (
                <span key={s} className="ruler__tick" style={{ left: s * PX_PER_SECOND }}>
                  {s % 2 === 0 ? formatRuler(s) : ""}
                </span>
              ))}
            </div>
            {ordered.map((track) => (
              <div key={track.id} className={`track-lane track-lane--${track.kind}`}>
                {track.kind === "video" && (
                  <span className="track-lane__hint">
                    <Film size={14} strokeWidth={1.75} />
                    {t("timeline.dropHint")}
                  </span>
                )}
              </div>
            ))}
            <div className="playhead" style={{ left: 0 }} />
          </div>
        </div>
      </div>
    </div>
  );
}
