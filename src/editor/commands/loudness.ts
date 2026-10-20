import type { Clip, Sequence } from "@vx/shared-types";
import type { EditCommand } from "../command";
import { FLICKS_PER_SECOND } from "../time";
import { sourceSpan } from "../timemap";

type MediaClip = Extract<Clip, { type: "media" }>;

/** Übliche Zielwerte (LUFS): Social/Streaming, Podcast/Apple, Rundfunk EBU R128, US-Rundfunk. */
export const LOUDNESS_TARGETS = [-14, -16, -23, -24] as const;

/**
 * Tonclips, auf die „Lautstärke anpassen“ wirkt: ausgewählte Tonclips und der Ton ausgewählter
 * Videoclips (eingebettet oder verknüpft). Standbilder haben keinen Ton; gesperrte Spuren bleiben.
 */
export function loudnessClips(seq: Sequence, selected: readonly string[]): MediaClip[] {
  const wanted = new Set(selected);
  const all = seq.tracks.filter((t) => !t.locked).flatMap((t) => t.clips);
  const groups = new Set(
    all.filter((c) => wanted.has(c.id) && c.linkGroup).map((c) => c.linkGroup as string),
  );
  return all.filter(
    (c): c is MediaClip =>
      c.type === "media" &&
      c.stream === "audio" &&
      c.timeMap.kind !== "freeze" &&
      (wanted.has(c.id) || (c.linkGroup !== undefined && groups.has(c.linkGroup))),
  );
}

/** Genutzter Quellbereich eines Clips in Sekunden (das wird gemessen). */
export function measuredRange(clip: MediaClip): { start: number; duration: number } {
  return {
    start: clip.sourceIn / FLICKS_PER_SECOND,
    duration: sourceSpan(clip.timeMap, clip.duration) / FLICKS_PER_SECOND,
  };
}

/** Ist das Angleichen an diesem Clip eingeschaltet? */
export function isNormalized(clip: Clip): boolean {
  const vol = clip.effects.find((e) => e.effectId === "core.volume");
  return vol?.params.normalize?.value === true;
}

function volumeOf(seq: Sequence, clipId: string) {
  for (const t of seq.tracks) {
    if (t.locked) continue;
    const c = t.clips.find((x) => x.id === clipId);
    if (c) return c.effects.find((e) => e.effectId === "core.volume");
  }
  return undefined;
}

/** Messung + Einschalten: je Clip seine Messwerte, ein Undo-Schritt für alle. */
export function applyLoudness(
  sequenceId: string,
  entries: { clipId: string; lufs: number; peak: number }[],
  target?: number,
): EditCommand {
  return {
    labelKey: "commands.normalizeLoudness",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      for (const { clipId, lufs, peak } of entries) {
        const vol = volumeOf(seq, clipId);
        if (!vol) continue;
        vol.params.normalize = { value: true };
        vol.params.measuredLufs = { value: Math.round(lufs * 10) / 10 };
        vol.params.measuredPeak = { value: Math.round(peak * 10) / 10 };
        if (target !== undefined) vol.params.targetLufs = { value: target };
      }
    },
  };
}

/** Angleichen ausschalten (Messwerte bleiben für ein späteres Einschalten). */
export function disableLoudness(sequenceId: string, clipIds: readonly string[]): EditCommand {
  return {
    labelKey: "commands.normalizeLoudness",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      for (const id of clipIds) {
        const vol = volumeOf(seq, id);
        if (vol) vol.params.normalize = { value: false };
      }
    },
  };
}

/** Zielwert für mehrere Clips setzen. */
export function setLoudnessTarget(
  sequenceId: string,
  clipIds: readonly string[],
  target: number,
): EditCommand {
  return {
    labelKey: "commands.loudnessTarget",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      for (const id of clipIds) {
        const vol = volumeOf(seq, id);
        if (vol) vol.params.targetLufs = { value: target };
      }
    },
  };
}
