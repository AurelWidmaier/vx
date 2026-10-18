import type { Clip } from "@vx/shared-types";
import { useTransport } from "../../editor/transport";

const speedOf = (c: Clip) =>
  c.type === "media" && c.timeMap.kind === "constant" ? c.timeMap.speed : 1;
const sourceInOf = (c: Clip) => (c.type === "media" ? c.sourceIn : 0);

/** Sequenzzeit → Clip-Inhaltszeit (Keyframes, Clip-Marker). */
export function sequenceToClip(clip: Clip, t: number): number {
  return sourceInOf(clip) + Math.round((t - clip.start) * speedOf(clip));
}

/** Clip-Inhaltszeit → Sequenzzeit. */
export function clipToSequence(clip: Clip, t: number): number {
  return clip.start + Math.round((t - sourceInOf(clip)) / speedOf(clip));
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
