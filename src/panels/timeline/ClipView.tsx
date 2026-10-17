import type { Clip, MediaAsset } from "@vx/shared-types";
import { AudioLines, ChevronRight, SeparatorVertical, Trash2 } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import {
  deleteSelectedClips,
  splitAtPlayhead,
  toggleAudioExtraction,
} from "../../editor/clip-actions";
import { hasEmbeddedAudio, withLinked } from "../../editor/commands/clips";
import { selectRootSequence, useEditor } from "../../editor/store";
import { FLICKS_PER_SECOND, formatClipDuration } from "../../editor/time";
import { cacheKey, useThumbnails } from "../../engine/thumbnails";
import { openContextMenu } from "../../ui/menu-store";
import { beginClipPointer, useClipPreview } from "./clip-drag";
import { ClipFilmstrip } from "./ClipFilmstrip";
import { ClipWaveform } from "./ClipWaveform";
import { useSlideOnMove } from "./use-slide-on-move";
import { useTimelineView } from "./view-store";

type MediaClip = Extract<Clip, { type: "media" }>;

/**
 * Ein Clip in der Timeline. Videoclips in drei Bändern (gemessen an der Vorlage):
 * Kopf 17 px mit Name/Dauer · Bilder 40 px · Tonstreifen 15 px mit dem eingebetteten Ton.
 * Reine bzw. extrahierte Audioclips: Wellenform über die ganze Höhe.
 */
export function ClipView({
  clip,
  trackKind,
  toX,
  embeddedAudio,
}: {
  clip: Clip;
  trackKind: string;
  toX: (flicks: number) => number;
  /** Im Videoclip angezeigter, verknüpfter Ton (Schema 2 `embedded`). */
  embeddedAudio?: MediaClip;
}) {
  const { t } = useTranslation();
  const asset = useEditor((s) =>
    clip.type === "media" ? (s.project.media[clip.mediaId] as MediaAsset | undefined) : undefined,
  );
  const rate = useEditor((s) => selectRootSequence(s).format.frameRate);
  const thumb = useThumbnails((s) => {
    const e = asset ? s.byKey[cacheKey(asset.fingerprint)] : undefined;
    return e?.state === "ready" ? e.url : undefined;
  });
  const isAudio = clip.type === "media" && clip.stream === "audio";
  const pxPerSecond = useTimelineView((s) => s.pxPerSecond);
  const selected = useUi((s) => s.selectedClips.includes(clip.id));
  const preview = useClipPreview((s) => (s.preview?.ids.includes(clip.id) ? s.preview : null));
  const rootRef = useRef<HTMLDivElement>(null);
  useSlideOnMove(rootRef, clip.start, pxPerSecond, preview !== null);

  // Vorschau während des Ziehens: verschoben bzw. getrimmt anzeigen, Modell bleibt unverändert.
  let start = clip.start;
  let duration = clip.duration;
  const trimStart = preview?.kind === "trim" && preview.edge === "start" ? preview.delta : 0;
  if (preview?.kind === "move") start += preview.delta;
  if (preview?.kind === "trim" && preview.edge === "end") duration += preview.delta;
  start += trimStart;
  duration -= trimStart;

  const speed = clip.type === "media" && clip.timeMap.kind === "constant" ? clip.timeMap.speed : 1;
  const gainOf = (c: MediaClip) =>
    Number(c.effects.find((e) => e.effectId === "core.volume")?.params.gainDb?.value ?? 0);
  const waveform = (audioClip: MediaClip, placement: "strip" | "fill") =>
    asset && (
      <ClipWaveform
        asset={asset}
        sourceStart={(audioClip.sourceIn + trimStart * speed) / FLICKS_PER_SECOND}
        duration={duration / FLICKS_PER_SECOND}
        speed={speed}
        gainDb={gainOf(audioClip)}
        pxPerSecond={pxPerSecond}
        clipLeft={toX(start)}
        placement={placement}
      />
    );

  const onContextMenu = (e: React.MouseEvent) => {
    const { selectedClips, setSelectedClips } = useUi.getState();
    if (!selectedClips.includes(clip.id)) {
      setSelectedClips(withLinked(selectRootSequence(useEditor.getState()), [clip.id]));
    }
    const seq = selectRootSequence(useEditor.getState());
    const embedded = hasEmbeddedAudio(seq, useUi.getState().selectedClips);
    const hasLinkedAudio = clip.type === "media" && clip.linkGroup !== undefined;
    openContextMenu(e, [
      {
        label: t("timeline.splitShort"),
        icon: SeparatorVertical,
        shortcut: "Mod+B",
        onSelect: splitAtPlayhead,
      },
      {
        label: t("timeline.deleteShort"),
        icon: Trash2,
        shortcut: "Delete",
        onSelect: () => deleteSelectedClips(false),
      },
      { kind: "separator" },
      {
        label: t(embedded ? "timeline.extractAudio" : "timeline.restoreAudio"),
        icon: AudioLines,
        // Strg+Umschalt+S ist „Speichern unter“; die Taste vergibt M2 (editierbare Profile).
        disabled: !hasLinkedAudio,
        onSelect: () => void toggleAudioExtraction(),
      },
    ]);
  };

  const name = asset?.name ?? "?";
  return (
    <div
      ref={rootRef}
      className={[
        "clip",
        isAudio ? "clip--audio" : "clip--video",
        !isAudio && embeddedAudio ? "has-audio" : "",
        selected ? "is-selected" : "",
        preview ? "is-dragging" : "",
        clip.enabled ? "" : "is-disabled",
      ]
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()}
      onPointerDown={(e) => beginClipPointer(e.nativeEvent, clip, trackKind, e.currentTarget)}
      onContextMenu={onContextMenu}
      // 1 px Fuge zum Nachbarclip (Vorlage): Breite um 1 px kürzer.
      style={{ left: toX(start), width: Math.max(2, toX(duration) - 1) }}
      title={name}
    >
      {isAudio ? (
        <>
          {clip.type === "media" && waveform(clip, "fill")}
          <span className="clip__head clip__head--float">
            <span className="clip__chip">{name}</span>
          </span>
        </>
      ) : (
        <>
          <span className="clip__head">
            <span className="clip__chip">{name}</span>
            <span className="clip__chip">{formatClipDuration(duration, rate)}</span>
            {selected && (
              <span className="clip__chip clip__speed">
                {speed.toFixed(2)}x
                <ChevronRight size={10} strokeWidth={2} />
              </span>
            )}
          </span>
          <span
            className="clip__thumbs"
            // Posterbild wiederholt, bis der Bildstreifen da ist (und für Standbilder).
            style={{ backgroundImage: thumb ? `url("${thumb}")` : undefined }}
          >
            {clip.type === "media" && asset?.kind === "video" && (
              <ClipFilmstrip
                asset={asset}
                sourceStart={(clip.sourceIn + trimStart * speed) / FLICKS_PER_SECOND}
                duration={duration / FLICKS_PER_SECOND}
                speed={speed}
                pxPerSecond={pxPerSecond}
                clipLeft={toX(start)}
              />
            )}
          </span>
          {embeddedAudio && <span className="clip__strip">{waveform(embeddedAudio, "strip")}</span>}
        </>
      )}
      <span className="clip__handle clip__handle--start" />
      <span className="clip__handle clip__handle--end" />
    </div>
  );
}
