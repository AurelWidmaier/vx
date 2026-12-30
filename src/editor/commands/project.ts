import type { ProjectFile, Rational, Sequence } from "@vx/shared-types";
import type { EditCommand } from "../command";
import type { SequenceSettings } from "../new-project";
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
      if (sequence) applyFrameRate(draft, sequence, rate);
    },
  };
}

/** Größe und Bildrate zusammen (Einstellungsdialog, Werkzeuge) = ein Undo-Schritt. */
export function setSequenceSettings(sequenceId: string, settings: SequenceSettings): EditCommand {
  return {
    labelKey: "commands.setFormat",
    apply(draft) {
      const sequence = draft.sequences[sequenceId];
      if (!sequence) return;
      const { format } = sequence;
      if (format.width !== settings.width) format.width = settings.width;
      if (format.height !== settings.height) format.height = settings.height;
      applyFrameRate(draft, sequence, settings.frameRate);
    },
  };
}

/** Bildrate im Entwurf setzen und alles aufs neue Raster legen (siehe `setSequenceFrameRate`). */
export function applyFrameRate(draft: ProjectFile, sequence: Sequence, rate: Rational): void {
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
}
