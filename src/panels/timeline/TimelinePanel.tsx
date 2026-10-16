import type { Clip, MediaAsset, Track } from "@vx/shared-types";
import {
  Eye,
  EyeOff,
  Film,
  Lock,
  LockOpen,
  Magnet,
  MousePointer2,
  Redo2,
  Scissors,
  Trash,
  Undo2,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useRef, type PointerEvent as ReactPointerEvent, type WheelEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { magneticInsertPoint, mainTrack, sequenceDuration } from "../../editor/commands/timeline";
import { useMediaDrag } from "../../editor/media-drag";
import { selectRootSequence, useEditor } from "../../editor/store";
import { FLICKS_PER_SECOND, snapToFrame } from "../../editor/time";
import { useTransport } from "../../editor/transport";
import { cacheKey, useThumbnails } from "../../engine/thumbnails";
import { IconButton } from "../../ui/IconButton";
import { formatRulerLabel, rulerStep, useTimelineView } from "./view-store";

/** Breite der Spurköpfe links (muss zu `--track-header-width` passen). */
const HEADER_WIDTH = 150;
/** So viel Leerraum bleibt hinter dem letzten Clip, damit man dorthin ziehen kann. */
const TAIL_SECONDS = 30;

export function TimelinePanel() {
  const { t } = useTranslation();
  const sequence = useEditor(selectRootSequence);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const lastStep = useEditor((s) => s.history.past.at(-1)?.labelKey);
  const nextStep = useEditor((s) => s.history.future[0]?.labelKey);
  const magnetic = useUi((s) => s.magnetic);
  const toggleMagnetic = useUi((s) => s.toggleMagnetic);
  const pxPerSecond = useTimelineView((s) => s.pxPerSecond);
  const setZoom = useTimelineView((s) => s.setZoom);
  const playhead = useTransport((s) => s.playhead);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Video oben (oberste Ebene zuerst), Audio darunter – wie im Compositing.
  const ordered = [
    ...sequence.tracks.filter((tr) => tr.kind === "video").reverse(),
    ...sequence.tracks.filter((tr) => tr.kind === "audio"),
  ];
  const mainId = mainTrack(sequence)?.id;
  const durationSec = sequenceDuration(sequence) / FLICKS_PER_SECOND;
  const contentWidth = Math.max((durationSec + TAIL_SECONDS) * pxPerSecond, 600);
  const toX = (flicks: number) => (flicks / FLICKS_PER_SECOND) * pxPerSecond;
  const isEmpty = sequence.tracks.every((tr) => tr.clips.length === 0);

  /** Zoomen mit fester Zeit unter dem Mauszeiger (bzw. unter dem Abspielkopf bei Buttons). */
  const zoomAround = (factor: number, clientX?: number) => {
    const el = scrollRef.current;
    if (!el) {
      setZoom(pxPerSecond * factor);
      return;
    }
    const rect = el.getBoundingClientRect();
    const anchorX =
      clientX !== undefined ? clientX - rect.left - HEADER_WIDTH : toX(playhead) - el.scrollLeft;
    const anchorSec = (el.scrollLeft + anchorX) / pxPerSecond;
    setZoom(pxPerSecond * factor);
    const newPps = useTimelineView.getState().pxPerSecond;
    el.scrollLeft = anchorSec * newPps - anchorX;
  };

  const onWheel = (e: WheelEvent) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoomAround(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX);
  };

  /** Klicken/Ziehen im Lineal setzt den Abspielkopf (bildgenau eingerastet). */
  const onRulerPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.type === "pointerdown") e.currentTarget.setPointerCapture(e.pointerId);
    else if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const left = e.currentTarget.getBoundingClientRect().left;
    const seconds = Math.max(0, (e.clientX - left) / pxPerSecond);
    useTransport
      .getState()
      .setPlayhead(snapToFrame(seconds * FLICKS_PER_SECOND, sequence.format.frameRate));
  };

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
        <IconButton
          icon={Magnet}
          label={t("timeline.magnet")}
          active={magnetic}
          onClick={toggleMagnetic}
        />
        <IconButton
          icon={ZoomOut}
          label={t("timeline.zoomOut")}
          onClick={() => zoomAround(1 / 1.5)}
        />
        <IconButton icon={ZoomIn} label={t("timeline.zoomIn")} onClick={() => zoomAround(1.5)} />
      </div>

      <div className="timeline__scroll" ref={scrollRef} onWheel={onWheel}>
        <div className="timeline__canvas" style={{ width: HEADER_WIDTH + contentWidth }}>
          <div className="timeline__ruler-row">
            <div className="timeline__corner" />
            <Ruler
              width={contentWidth}
              pxPerSecond={pxPerSecond}
              onPointerDown={onRulerPointer}
              onPointerMove={onRulerPointer}
            />
          </div>

          <div className="timeline__rows" data-timeline-lanes="" data-px-per-second={pxPerSecond}>
            {ordered.map((track) => (
              <div
                key={track.id}
                className={["track-row", track.id === mainId ? "is-main" : ""].join(" ")}
              >
                <TrackHeader track={track} isMain={track.id === mainId} />
                <div
                  className={`track-lane track-lane--${track.kind}`}
                  data-track-id={track.id}
                  style={{ width: contentWidth }}
                >
                  {track.clips.map((clip) => (
                    <ClipView key={clip.id} clip={clip} toX={toX} />
                  ))}
                  {track.id === mainId && isEmpty && (
                    <span className="track-lane__hint">
                      <Film size={14} strokeWidth={1.75} />
                      {t("timeline.dropHint")}
                    </span>
                  )}
                </div>
              </div>
            ))}
            {/* Ablagefläche für eine neue Spur */}
            <div className="track-row track-row--new">
              <div className="track-header track-header--new" />
              <div
                className="track-lane track-lane--new"
                data-track-id=""
                style={{ width: contentWidth }}
              />
            </div>
          </div>

          <DropIndicator toX={toX} />
          <div className="playhead" style={{ left: HEADER_WIDTH + toX(playhead) }} />
        </div>
      </div>
    </div>
  );
}

function Ruler({
  width,
  pxPerSecond,
  onPointerDown,
  onPointerMove,
}: {
  width: number;
  pxPerSecond: number;
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  const step = rulerStep(pxPerSecond);
  const count = Math.ceil(width / (step * pxPerSecond)) + 1;
  return (
    <div
      className="ruler"
      style={{ width }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
    >
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="ruler__tick" style={{ left: i * step * pxPerSecond }}>
          {formatRulerLabel(i * step, step)}
        </span>
      ))}
    </div>
  );
}

function TrackHeader({ track, isMain }: { track: Track; isMain: boolean }) {
  const { t } = useTranslation();
  const LockIcon = track.locked ? Lock : LockOpen;
  const ViewIcon =
    track.kind === "video" ? (track.hidden ? EyeOff : Eye) : track.muted ? VolumeX : Volume2;
  return (
    <div className={`track-header track-header--${track.kind}`}>
      <span className="track-header__name">
        {track.name}
        {isMain && <span className="track-header__main">{t("timeline.mainTrack")}</span>}
      </span>
      {/* Sperren/Ausblenden/Stumm werden zu Befehlen in einer späteren Aufgabe. */}
      <IconButton icon={LockIcon} label={t("timeline.lock")} disabled />
      <IconButton
        icon={ViewIcon}
        label={t(track.kind === "video" ? "timeline.visible" : "timeline.mute")}
        disabled
      />
    </div>
  );
}

function ClipView({ clip, toX }: { clip: Clip; toX: (flicks: number) => number }) {
  const asset = useEditor((s) =>
    clip.type === "media" ? (s.project.media[clip.mediaId] as MediaAsset | undefined) : undefined,
  );
  const thumb = useThumbnails((s) => {
    const e = asset ? s.byKey[cacheKey(asset.fingerprint)] : undefined;
    return e?.state === "ready" ? e.url : undefined;
  });
  const isAudio = clip.type === "media" && clip.stream === "audio";
  return (
    <div
      className={["clip", isAudio ? "clip--audio" : "clip--video"].join(" ")}
      style={{
        left: toX(clip.start),
        width: Math.max(2, toX(clip.duration)),
        // Filmstreifen-Optik: Posterbild wiederholt; echte Bildfolge kommt mit dem Thumbnail-Streifen.
        backgroundImage: !isAudio && thumb ? `url("${thumb}")` : undefined,
      }}
      title={asset?.name}
    >
      <span className="clip__label">{asset?.name ?? "?"}</span>
    </div>
  );
}

/** Zeigt beim Ziehen aus dem Medienpool, wo der Clip landen wird. */
function DropIndicator({ toX }: { toX: (flicks: number) => number }) {
  const target = useMediaDrag((s) => s.target);
  const magnetic = useUi((s) => s.magnetic);
  const sequence = useEditor(selectRootSequence);
  if (!target) return null;
  const main = mainTrack(sequence);
  const onMain =
    magnetic && main !== undefined && (target.trackId === null || target.trackId === main.id);
  const at = onMain
    ? magneticInsertPoint(main, target.at)
    : snapToFrame(target.at, sequence.format.frameRate);
  return <div className="drop-indicator" style={{ left: HEADER_WIDTH + toX(at) }} />;
}
