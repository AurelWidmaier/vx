import {
  fxEffectOf,
  isAdjustmentClip,
  isFxClip,
  isStickerClip,
  isTextClip,
} from "../../editor/commands/timeline";
import { stickerChar } from "../../engine/stickers";
import { effectManifest } from "../../engine/effects";
import { clipText } from "../../editor/text-actions";
import type { Clip, MediaAsset, TrackKind } from "@vx/shared-types";
import { ChevronRight, Layers, Rewind, Snowflake, Type, Sparkles } from "lucide-react";
import { memo, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { isMotionClip } from "../../editor/motion";
import { commandEntry } from "../../app/commands/menu";
import { useUi } from "../../app/ui-store";
import { splitClipAt } from "../../editor/clip-actions";
import { hasEmbeddedAudio, withLinked } from "../../editor/commands/clips";
import { visibleClipMarkers } from "../../editor/commands/markers";
import { markerMenuEntries, openMarkerList } from "../../editor/marker-actions";
import { selectRootSequence, useEditor } from "../../editor/store";
import { FLICKS_PER_SECOND, formatClipDuration, snapToFrame } from "../../editor/time";
import { averageSpeed, clipSourceAt } from "../../editor/timemap";
import { cacheKey, useThumbnails } from "../../engine/thumbnails";
import { openContextMenu } from "../../ui/menu-store";
import { beginMove, beginSlide, beginSlip, useClipPreview } from "./clip-drag";
import { AnimationBands } from "./AnimationBands";
import { ClipFilmstrip } from "./ClipFilmstrip";
import { ClipKeyframes } from "./ClipKeyframes";
import { ClipWaveform } from "./ClipWaveform";
import { useSlideOnMove } from "./use-slide-on-move";
import { useTimelineView } from "./view-store";
import { bladeTime } from "./blade";
import { useTransport } from "../../editor/transport";
import { addKeyframesAt } from "../../editor/keyframe-actions";

type MediaClip = Extract<Clip, { type: "media" }>;

/**
 * Ein Clip in der Timeline. Videoclips in drei Bändern (gemessen an der Vorlage):
 * Kopf 17 px mit Name/Dauer · Bilder 40 px · Tonstreifen 15 px mit dem eingebetteten Ton.
 * Reine bzw. extrahierte Audioclips: Wellenform über die ganze Höhe.
 */
/** Angezeigter Name eines Effekts (Manifest, Sprache der Oberfläche). */
const effectLabel = (effectId: string, language: string) => {
  const { label } = effectManifest(effectId);
  return language.startsWith("de") ? label.de : label.en;
};

/** Clip-ID der Landestelle beim Ziehen aus dem Medienpool (`media-drag.ts`). */
export const DROP_GHOST_ID = "drag-preview";

export const ClipView = memo(function ClipView({
  clip,
  trackKind,
  toX,
  embeddedAudio,
  floating = false,
}: {
  clip: Clip;
  trackKind: TrackKind;
  toX: (flicks: number) => number;
  /** Im Videoclip angezeigter, verknüpfter Ton (Schema 2 `embedded`). */
  embeddedAudio?: MediaClip;
  /** Kopie, die beim Ziehen unter der Maus schwebt (nur Anzeige). */
  floating?: boolean;
}) {
  const { t, i18n } = useTranslation();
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
  const dragKind = useClipPreview((s) =>
    s.preview?.ids.includes(clip.id) ? s.preview.kind : null,
  );
  // Beim Verschieben gleiten die Nachbarn; beim Trimmen folgen alle direkt der Maus.
  const still = useClipPreview((s) => s.preview !== null && s.preview.kind !== "move");
  const rootRef = useRef<HTMLDivElement>(null);
  const tool = useUi((s) => s.tool);
  const blade = tool === "blade";
  const bladeHoverAt = useTimelineView((s) =>
    s.bladeHover?.clipId === clip.id ? s.bladeHover.at : null,
  );
  useSlideOnMove(rootRef, clip.start, pxPerSecond, floating || dragKind !== null || still);

  // Während einer Geste ist `clip` schon der Clip aus dem gerechneten Ergebnis (`ClipPreview.result`).
  const { start, duration } = clip;

  const speed = averageSpeed(clip);
  const isCurve = clip.type === "media" && clip.timeMap.kind === "curve";
  const isFreeze = clip.type === "media" && clip.timeMap.kind === "freeze";
  const isReversed = clip.type === "media" && clip.reversed === true && !isFreeze;
  // Bildstreifen/Tonlinie bei Speed Ramp exakt entlang der Kurve: sie zählen in Ausgabezeit des
  // Clips, `mapTime` rechnet je Kachel/Säule in Quellzeit um (dieselbe Abbildung wie `resolve()`).
  const mapTime = useMemo(
    () =>
      clip.type === "media" && (clip.timeMap.kind !== "constant" || clip.reversed)
        ? (local: number) => clipSourceAt(clip, local * FLICKS_PER_SECOND) / FLICKS_PER_SECOND
        : undefined,
    [clip],
  );
  const stripStart = (sourceIn: number) => (mapTime ? 0 : sourceIn / FLICKS_PER_SECOND);
  const stripSpeed = mapTime ? 1 : speed;
  const gainOf = (c: MediaClip) =>
    Number(c.effects.find((e) => e.effectId === "core.volume")?.params.gainDb?.value ?? 0);
  const waveform = (audioClip: MediaClip, placement: "strip" | "fill") =>
    asset && (
      <ClipWaveform
        asset={asset}
        sourceStart={stripStart(audioClip.sourceIn)}
        duration={duration / FLICKS_PER_SECOND}
        speed={stripSpeed}
        mapTime={mapTime}
        gainDb={gainOf(audioClip)}
        pxPerSecond={pxPerSecond}
        clipLeft={toX(start)}
        placement={placement}
      />
    );

  /** Teilen-Werkzeug: Schnittstelle unter der Maus (Flicks) oder `null`. */
  const bladeAt = (e: React.PointerEvent<HTMLDivElement>) =>
    bladeTime({
      clipStart: clip.start,
      clipDuration: clip.duration,
      offsetPx: e.clientX - e.currentTarget.getBoundingClientRect().left,
      pxPerSecond,
      playhead: useTransport.getState().playhead,
      snapping: useUi.getState().snapping,
    });

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Umschalt+Klick: Keyframe an der Klickstelle (Kopf springt dorthin).
    if (!blade && e.shiftKey && e.button === 0) {
      e.stopPropagation();
      const offset = e.clientX - e.currentTarget.getBoundingClientRect().left;
      const t = snapToFrame(clip.start + (offset / pxPerSecond) * FLICKS_PER_SECOND, rate);
      const seq = selectRootSequence(useEditor.getState());
      useUi.getState().setSelectedClips(withLinked(seq, [clip.id], useUi.getState().linked));
      useTransport.getState().setPlayhead(t);
      addKeyframesAt(t, [clip.id]);
      return;
    }
    if (!blade) {
      const el = e.currentTarget;
      if (tool !== "trim") beginMove(e.nativeEvent, clip, trackKind, el);
      else if ((e.target as HTMLElement).closest(".clip__head"))
        beginSlide(e.nativeEvent, clip, el);
      else beginSlip(e.nativeEvent, clip, el);
      return;
    }
    if (e.button !== 0) return;
    e.stopPropagation();
    const at = bladeAt(e);
    if (at !== null) splitClipAt(clip.id, at);
  };

  const diamonds = (
    <ClipKeyframes
      clip={clip}
      partners={embeddedAudio ? [embeddedAudio] : []}
      start={start}
      duration={duration}
      toX={toX}
    />
  );

  const onContextMenu = (e: React.MouseEvent) => {
    const { selectedClips, setSelectedClips } = useUi.getState();
    if (!selectedClips.includes(clip.id)) {
      const seq = selectRootSequence(useEditor.getState());
      setSelectedClips(withLinked(seq, [clip.id], useUi.getState().linked));
    }
    const seq = selectRootSequence(useEditor.getState());
    const embedded = hasEmbeddedAudio(seq, useUi.getState().selectedClips);
    const hasLinkedAudio = clip.type === "media" && clip.linkGroup !== undefined;
    const audio = commandEntry("timeline.extractAudio", t, {
      label: t(embedded ? "timeline.extractAudio" : "timeline.restoreAudio"),
    });
    openContextMenu(e, [
      commandEntry("edit.cut", t),
      commandEntry("edit.copy", t),
      commandEntry("edit.paste", t),
      commandEntry("clip.duplicate", t),
      { kind: "separator" },
      commandEntry("timeline.split", t, { label: t("timeline.splitShort") }),
      commandEntry("clip.freezeFrame", t),
      commandEntry("clip.reverse", t),
      commandEntry("timeline.delete", t, { label: t("timeline.deleteShort") }),
      commandEntry("timeline.rippleDelete", t),
      commandEntry("timeline.toggleClip", t, {
        label: t(clip.enabled ? "timeline.disableClip" : "timeline.enableClip"),
      }),
      commandEntry("timeline.addMarker", t),
      { kind: "separator" },
      audio.kind === undefined || audio.kind === "item"
        ? { ...audio, disabled: audio.disabled || !hasLinkedAudio }
        : audio,
    ]);
  };

  const adjustment = isAdjustmentClip(clip);
  const text = isTextClip(clip);
  const fxEffect = isFxClip(clip) ? fxEffectOf(clip) : undefined;
  const fx = isFxClip(clip);
  const sticker = isStickerClip(clip);
  const motion = isMotionClip(clip);
  const stickerId = sticker && clip.type === "generator" ? clip.params.sticker?.value : undefined;
  const name = motion
    ? t("timeline.motionClip")
    : sticker
      ? `${typeof stickerId === "string" ? stickerChar(stickerId) : ""} ${t("timeline.stickerClip")}`
      : adjustment
        ? t("timeline.adjustmentClip")
        : fx
          ? fxEffect
            ? effectLabel(fxEffect.effectId, i18n.language)
            : t("timeline.effectClip")
          : text
            ? clipText(clip).replace(/\s+/g, " ") || t("timeline.textClip")
            : (asset?.name ?? "?");
  return (
    <div
      ref={rootRef}
      className={[
        "clip",
        isAudio ? "clip--audio" : "clip--video",
        adjustment ? "clip--adjustment" : "",
        text ? "clip--text" : "",
        fx ? "clip--fx" : "",
        sticker ? "clip--sticker" : "",
        motion ? "clip--motion" : "",
        !isAudio && embeddedAudio ? "has-audio" : "",
        selected ? "is-selected" : "",
        floating ? "is-floating" : "",
        !floating && (dragKind === "move" || clip.id === DROP_GHOST_ID) ? "is-landing" : "",
        dragKind !== null && dragKind !== "move" ? "is-editing" : "",
        clip.enabled ? "" : "is-disabled",
        blade ? "is-blade" : "",
      ]
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()}
      onPointerDown={onPointerDown}
      onPointerMove={
        blade
          ? (e) => {
              const at = bladeAt(e);
              useTimelineView.setState({
                bladeHover: at === null ? null : { clipId: clip.id, at },
              });
            }
          : undefined
      }
      onPointerLeave={() => {
        if (useTimelineView.getState().bladeHover?.clipId === clip.id) {
          useTimelineView.setState({ bladeHover: null });
        }
      }}
      data-clip-id={floating ? undefined : clip.id}
      onContextMenu={onContextMenu}
      // 1 px Fuge zum Nachbarclip (Vorlage): Breite um 1 px kürzer.
      style={{ left: toX(start), width: Math.max(2, toX(duration) - 1) }}
      title={name}
    >
      {isAudio ? (
        <>
          {clip.type === "media" && waveform(clip, "fill")}
          {diamonds}
          <span className="clip__head clip__head--float">
            <span className="clip__chip">{name}</span>
          </span>
        </>
      ) : (
        <>
          <span className="clip__head">
            {isFreeze && (
              <span className="clip__chip clip__freeze">
                <Snowflake size={10} strokeWidth={2} aria-hidden />
                {t("timeline.freezeBadge")}
              </span>
            )}
            {isReversed && (
              <span className="clip__chip clip__freeze">
                <Rewind size={10} strokeWidth={2} aria-hidden />
                {t("timeline.reversedBadge")}
              </span>
            )}
            <span className="clip__chip">{name}</span>
            <span className="clip__chip clip__duration">{formatClipDuration(duration, rate)}</span>
            {adjustment && <Layers size={11} strokeWidth={2} aria-hidden className="clip__icon" />}
            {text && <Type size={11} strokeWidth={2} aria-hidden className="clip__icon" />}
            {(fx || clip.effects.some((e) => e.effectId.startsWith("fx."))) && (
              <Sparkles size={11} strokeWidth={2} aria-hidden className="clip__icon" />
            )}
            {selected && !isFreeze && !adjustment && !text && !fx && !sticker && (
              <span className="clip__chip clip__speed">
                {isCurve ? t("inspector.speedCurve") : `${speed.toFixed(2)}x`}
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
                sourceStart={stripStart(clip.sourceIn)}
                duration={duration / FLICKS_PER_SECOND}
                speed={stripSpeed}
                mapTime={mapTime}
                pxPerSecond={pxPerSecond}
                clipLeft={toX(start)}
              />
            )}
            <AnimationBands clip={clip} pxPerSecond={pxPerSecond} />
            {diamonds}
          </span>
          {embeddedAudio && <span className="clip__strip">{waveform(embeddedAudio, "strip")}</span>}
        </>
      )}
      <span className="clip__handle clip__handle--start" />
      <span className="clip__handle clip__handle--end" />
      {visibleClipMarkers(clip).map(({ marker, at }) => (
        <span
          key={marker.id}
          className="clip__marker"
          style={{ left: toX(at) - toX(start), background: `var(--marker-${marker.color})` }}
          title={marker.label || undefined}
          onDoubleClick={(e) => {
            e.stopPropagation();
            openMarkerList({ clipId: clip.id, id: marker.id });
          }}
          onContextMenu={(e) => {
            e.stopPropagation();
            openContextMenu(e, markerMenuEntries({ clipId: clip.id, id: marker.id }, marker.color));
          }}
        />
      ))}
      {blade && bladeHoverAt !== null && (
        <span className="clip__blade" style={{ left: toX(bladeHoverAt) - toX(clip.start) }} />
      )}
    </div>
  );
});
