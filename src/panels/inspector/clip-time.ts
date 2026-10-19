import type { Clip } from "@vx/shared-types";
import { localAt, sourceAt } from "../../editor/timemap";
import { useTransport } from "../../editor/transport";

/** Sequenzzeit → Clip-Inhaltszeit (Keyframes, Clip-Marker) – über die Zeitabbildung (auch Speed Ramp). */
export function sequenceToClip(clip: Clip, t: number): number {
  return clip.type === "media"
    ? sourceAt(clip.timeMap, clip.sourceIn, clip.duration, t - clip.start)
    : t - clip.start;
}

/** Clip-Inhaltszeit → Sequenzzeit. */
export function clipToSequence(clip: Clip, t: number): number {
  return clip.type === "media"
    ? clip.start + localAt(clip.timeMap, clip.sourceIn, clip.duration, t)
    : clip.start + t;
}

/**
 * Clip-Inhaltszeit des Abspielkopfs, solange er im Clip steht (sonst `null`): daran hängen
 * Keyframes und die angezeigten Werte. Abonniert nur dieses Ergebnis.
 */
export function useClipTime(clip: Clip): number | null {
  return useTransport((s) =>
    s.playhead >= clip.start && s.playhead < clip.start + clip.duration
      ? sequenceToClip(clip, s.playhead)
      : null,
  );
}
