import type { Rational } from "@vx/shared-types";
import type { EditCommand } from "../command";
import { floorToFrame, frameToFlicks, snapToFrame } from "../time";
import { durationForSpan } from "../timemap";

export function renameProject(name: string): EditCommand {
  return {
    labelKey: "commands.renameProject",
    // Tippen im Namensfeld ergibt einen Undo-Schritt statt einen pro Buchstabe.
    mergeKey: "rename-project",
    apply(draft) {
      if (draft.name === name) return;
      draft.name = name;
    },
  };
}

/**
 * Farbmanagement (Profi) für das Projekt an/aus. Eingestellte Eingangsfarbräume, Log-Farbräder und
 * LUT-Stellen bleiben beim Ausschalten erhalten und wirken nur nicht (`vx_core::resolve`).
 */
export function setColorManagement(on: boolean): EditCommand {
  return {
    labelKey: "commands.colorManagement",
    apply(draft) {
      draft.colorManagement = on;
    },
  };
}

export function setSequenceSize(sequenceId: string, width: number, height: number): EditCommand {
  return {
    labelKey: "commands.setFormat",
    apply(draft) {
      const format = draft.sequences[sequenceId]?.format;
      if (!format || (format.width === width && format.height === height)) return;
      format.width = width;
      format.height = height;
    },
  };
}

/** Bildraten zur Auswahl (wie in Profi-Schnittprogrammen; 29,97/59,94 mit Drop-Frame-Timecode). */
export const FRAME_RATES: Rational[] = [
  { num: 24000, den: 1001 },
  { num: 24, den: 1 },
  { num: 25, den: 1 },
  { num: 30000, den: 1001 },
  { num: 30, den: 1 },
  { num: 50, den: 1 },
  { num: 60000, den: 1001 },
  { num: 60, den: 1 },
];

/**
 * Ändert die Bildrate der Sequenz. Alle Schnitte (Clip-Anfänge/-Enden, Marker) rasten auf das neue
 * Bildraster ein. Gleiche Grenzen ergeben gleiche Werte, aneinanderliegende Clips bleiben also
 * lückenlos. Ein Ende, das durch Aufrunden über das Quellmaterial hinausginge, wird abgerundet.
 */
export function setSequenceFrameRate(sequenceId: string, rate: Rational): EditCommand {
  return {
    labelKey: "commands.setFrameRate",
    apply(draft) {
      const sequence = draft.sequences[sequenceId];
      if (!sequence) return;
      const old = sequence.format.frameRate;
      if (old.num === rate.num && old.den === rate.den) return;
      sequence.format.frameRate = { num: rate.num, den: rate.den };
      const minDuration = frameToFlicks(1, rate);
      for (const track of sequence.tracks) {
        for (const clip of track.clips) {
          const end = clip.start + clip.duration;
          clip.start = snapToFrame(clip.start, rate);
          let newEnd = snapToFrame(end, rate);
          if (clip.type === "media") {
            const asset = draft.media[clip.mediaId];
            if (asset && asset.kind !== "image") {
              // Ende der Quelle in Sequenzzeit (über die Zeitabbildung, auch bei Speed Ramp)
              const maxEnd =
                clip.start +
                durationForSpan(clip.timeMap, clip.duration, asset.info.duration - clip.sourceIn);
              if (newEnd > maxEnd) newEnd = clip.start + floorToFrame(maxEnd - clip.start, rate);
            }
          }
          clip.duration = Math.max(minDuration, newEnd - clip.start);
        }
      }
      for (const marker of sequence.markers) marker.t = snapToFrame(marker.t, rate);
    },
  };
}
