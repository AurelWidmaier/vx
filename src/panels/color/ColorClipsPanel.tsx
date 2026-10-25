import type { Clip, MediaAsset, Sequence } from "@vx/shared-types";
import { Film, Layers } from "lucide-react";
import { useRef, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { canHoldGrade, isGraded } from "../../editor/commands/grade";
import { clipEnd, sequenceDuration } from "../../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../../editor/store";
import { useTransport } from "../../editor/transport";
import { useThumbnailUrl } from "../../engine/thumbnails";
import { useCore } from "../../engine/useCore";
import { EmptyState } from "../../ui/Feedback";

/** Clips, die eine Farbkorrektur tragen können, in Zeitfolge (bei gleichem Start: obere Spur zuerst). */
function gradableClips(seq: Sequence): { clip: Clip; track: number }[] {
  return seq.tracks
    .flatMap((t, track) =>
      t.kind === "video" ? t.clips.filter(canHoldGrade).map((clip) => ({ clip, track })) : [],
    )
    .sort((a, b) => a.clip.start - b.clip.start || b.track - a.track);
}

/** Clip wählen und den Kopf hineinsetzen (bleibt stehen, wenn er schon im Clip ist). */
function pick(clip: Clip): void {
  useUi.getState().setSelectedClips([clip.id]);
  useUi.getState().setGradeLayer(null);
  const { playhead, setPlayhead } = useTransport.getState();
  if (playhead < clip.start || playhead >= clipEnd(clip)) setPlayhead(clip.start);
}

/**
 * Unten im Farb-Workspace: Clip-Streifen (Vorschaubild, Nummer, Start-Timecode, Markierung
 * „gegradet“) und eine kompakte Timeline (Spuren, Clips, Abspielkopf). Klick wählt den Clip, auf
 * den das Grading wirkt.
 */
export function ColorClipsPanel() {
  const { t } = useTranslation();
  const seq = useEditor(selectRootSequence);
  const media = useEditor((s) => s.project.media);
  const selected = useUi((s) => s.selectedClips);
  const clips = gradableClips(seq);
  if (clips.length === 0) {
    return <EmptyState icon={Film} title={t("grade.clipsEmpty")} />;
  }
  return (
    <div className="color-clips">
      <div className="color-clips__strip" role="listbox" aria-label={t("panels.colorClips")}>
        {clips.map(({ clip }, i) => (
          <ClipTile
            key={clip.id}
            clip={clip}
            index={i}
            asset={clip.type === "media" ? media[clip.mediaId] : undefined}
            selected={selected.includes(clip.id)}
            frameRate={seq.format.frameRate}
          />
        ))}
      </div>
      <MiniTimeline seq={seq} selected={selected} />
    </div>
  );
}

function ClipTile({
  clip,
  index,
  asset,
  selected,
  frameRate,
}: {
  clip: Clip;
  index: number;
  asset: MediaAsset | undefined;
  selected: boolean;
  frameRate: Sequence["format"]["frameRate"];
}) {
  const { t } = useTranslation();
  const core = useCore();
  const graded = isGraded(clip);
  const timecode = core
    ? core.timecodeAt(Math.round(clip.start), frameRate.num, frameRate.den, true)
    : "";
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      className={["color-clip", selected ? "is-selected" : ""].join(" ").trim()}
      onClick={() => pick(clip)}
    >
      <span className="color-clip__thumb">
        {asset ? <Thumb asset={asset} /> : <Layers size={18} aria-hidden />}
        {graded && (
          <span
            className="color-clip__graded"
            title={t("grade.graded")}
            aria-label={t("grade.graded")}
          />
        )}
      </span>
      <span className="color-clip__meta">
        <span className="color-clip__index">{index + 1}</span>
        <span className="color-clip__tc">{timecode}</span>
      </span>
    </button>
  );
}

function Thumb({ asset }: { asset: MediaAsset }) {
  const url = useThumbnailUrl(asset);
  return url ? <img src={url} alt="" draggable={false} /> : <Film size={18} aria-hidden />;
}

/** Kompakte Timeline: Videospuren (oben = oberste), Clips als Balken, Abspielkopf; Ziehen = Suchen. */
function MiniTimeline({ seq, selected }: { seq: Sequence; selected: string[] }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const playhead = useTransport((s) => s.playhead);
  const duration = Math.max(1, sequenceDuration(seq));
  const tracks = seq.tracks.filter((tr) => tr.kind === "video").reverse();
  const pct = (v: number) => `${(v / duration) * 100}%`;
  const seek = (e: PointerEvent<HTMLDivElement>) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    useTransport.getState().setPlayhead(x * duration);
  };
  return (
    <div
      className="color-mini"
      role="slider"
      tabIndex={-1}
      aria-label={t("panels.timeline")}
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={playhead}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        seek(e);
      }}
      onPointerMove={(e) => {
        if (e.buttons & 1) seek(e);
      }}
    >
      <div ref={ref} className="color-mini__lanes">
        {tracks.map((tr) => (
          <div key={tr.id} className="color-mini__track">
            {tr.clips.map((c) => (
              <span
                key={c.id}
                className={[
                  "color-mini__clip",
                  selected.includes(c.id) ? "is-selected" : "",
                  canHoldGrade(c) && isGraded(c) ? "is-graded" : "",
                ]
                  .join(" ")
                  .replace(/\s+/g, " ")
                  .trim()}
                style={{ left: pct(c.start), width: pct(c.duration) }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || !canHoldGrade(c)) return;
                  e.stopPropagation();
                  pick(c);
                }}
              />
            ))}
          </div>
        ))}
        <span className="color-mini__playhead" style={{ left: pct(playhead) }} />
      </div>
    </div>
  );
}
