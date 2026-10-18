import type { Clip, Marker, MarkerColor, Sequence } from "@vx/shared-types";
import type { EditCommand } from "../command";
import { newId } from "../new-project";
import { clipEnd } from "./timeline";

/** Reihenfolge der Markerfarben; „Neue Farbe“ (Alt+M) nimmt die nächste. */
export const MARKER_COLORS: readonly MarkerColor[] = [
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "purple",
  "pink",
];

export function nextMarkerColor(color: MarkerColor): MarkerColor {
  return MARKER_COLORS[(MARKER_COLORS.indexOf(color) + 1) % MARKER_COLORS.length];
}

const speedOf = (c: Clip) =>
  c.type === "media" && c.timeMap.kind === "constant" ? c.timeMap.speed : 1;

/** Clip-Marker-Zeit (Quellzeit bzw. ab Clipanfang) → Sequenzzeit. */
export function clipMarkerToSequence(clip: Clip, t: number): number {
  return clip.type === "media"
    ? clip.start + Math.round((t - clip.sourceIn) / speedOf(clip))
    : clip.start + t;
}

/** Sequenzzeit → Clip-Marker-Zeit (Umkehrung von `clipMarkerToSequence`). */
export function sequenceToClipMarker(clip: Clip, at: number): number {
  return clip.type === "media"
    ? clip.sourceIn + Math.round((at - clip.start) * speedOf(clip))
    : at - clip.start;
}

/** Clip-Marker, die im sichtbaren (getrimmten) Bereich liegen, mit ihrer Sequenzzeit. */
export function visibleClipMarkers(clip: Clip): { marker: Marker; at: number }[] {
  return clip.markers
    .map((marker) => ({ marker, at: clipMarkerToSequence(clip, marker.t) }))
    .filter(({ at }) => at >= clip.start && at < clipEnd(clip));
}

/** Alle Markerzeiten der Sequenz (Sequenz- und sichtbare Clip-Marker), sortiert. */
export function allMarkerTimes(seq: Sequence): number[] {
  const times = seq.markers.map((m) => m.t);
  for (const track of seq.tracks) {
    for (const clip of track.clips) times.push(...visibleClipMarkers(clip).map((v) => v.at));
  }
  return [...new Set(times)].sort((a, b) => a - b);
}

/** Nächster Marker nach bzw. vor `t` (oder `null`). */
export function adjacentMarker(seq: Sequence, t: number, dir: 1 | -1): number | null {
  const times = allMarkerTimes(seq);
  const found = dir > 0 ? times.find((m) => m > t) : times.findLast((m) => m < t);
  return found ?? null;
}

const newMarker = (t: number, color: MarkerColor): Marker => ({
  id: newId("mk"),
  t,
  label: "",
  color,
  note: "",
});

/**
 * Sequenz-Marker bei `t` setzen – liegt dort schon einer, wird er entfernt (M schaltet um, so
 * braucht man zum schnellen Korrigieren keine Liste).
 */
export function toggleSequenceMarker(
  sequenceId: string,
  t: number,
  color: MarkerColor,
): EditCommand {
  return {
    labelKey: "commands.marker",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      const existing = seq.markers.findIndex((m) => m.t === t);
      if (existing >= 0) seq.markers.splice(existing, 1);
      else {
        seq.markers.push(newMarker(t, color));
        seq.markers.sort((a, b) => a.t - b.t);
      }
    },
  };
}

/** Clip-Marker an der Sequenzzeit `at` auf die Clips setzen (bzw. dort vorhandene entfernen). */
export function toggleClipMarkers(
  sequenceId: string,
  clipIds: string[],
  at: number,
  color: MarkerColor,
): EditCommand {
  return {
    labelKey: "commands.marker",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      for (const track of seq.tracks) {
        if (track.locked) continue;
        for (const clip of track.clips) {
          if (!clipIds.includes(clip.id) || at < clip.start || at >= clipEnd(clip)) continue;
          const t = sequenceToClipMarker(clip, at);
          const existing = clip.markers.findIndex((m) => m.t === t);
          if (existing >= 0) clip.markers.splice(existing, 1);
          else {
            clip.markers.push(newMarker(t, color));
            clip.markers.sort((a, b) => a.t - b.t);
          }
        }
      }
    },
  };
}
