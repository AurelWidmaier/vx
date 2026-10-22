import type { Clip, ParamValue, Sequence } from "@vx/shared-types";
import { defaultParams, newEffectInstance } from "../../engine/effects";
import type { EditCommand } from "../command";
import { opacityEffect } from "../default-effects";
import { newId } from "../new-project";
import type { Cue } from "../srt";
import { FLICKS_PER_SECOND, frameToFlicks, snapToFrame } from "../time";
import { addTrack, isTextClip, TEXT_GENERATOR } from "./timeline";

/** Untertitel stehen unten im Bild: Mitte des Texts bei +33 % der Höhe (unter der Mitte). */
export const SUBTITLE_POSITION = 0.33;

/** Text-Clip eines Untertitels (Werte = Vorlage, dazu Text und Lage unten). */
function subtitleClip(
  seq: Sequence,
  start: number,
  duration: number,
  text: string,
  style: Record<string, ParamValue>,
): Clip {
  const params = { ...defaultParams(TEXT_GENERATOR) };
  for (const [k, v] of Object.entries(style)) params[k] = { value: v };
  params.text = { value: text };
  const transform = newEffectInstance("core.transform");
  transform.params.position = { value: [0, Math.round(seq.format.height * SUBTITLE_POSITION)] };
  return {
    type: "generator",
    id: newId("c"),
    start,
    duration,
    enabled: true,
    effects: [transform, opacityEffect()],
    markers: [],
    generatorId: TEXT_GENERATOR,
    params,
  };
}

/**
 * Untertitel (aus SRT/VTT) als Text-Clips auf der Spur `trackName` (vorhanden und frei, sonst neu) –
 * ein Undo-Schritt.
 * Zeiten auf ganze Bilder; überlappt ein Untertitel den nächsten, endet er dort (eine Spur darf
 * sich nicht überlappen), mindestens ein Bild lang. `offset` verschiebt alle (Flicks).
 */
export function insertSubtitles(
  sequenceId: string,
  cues: Cue[],
  style: Record<string, ParamValue>,
  trackName: string,
  offset = 0,
): EditCommand {
  return {
    labelKey: "commands.insertSubtitles",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq || cues.length === 0) return;
      const rate = seq.format.frameRate;
      const frame = frameToFlicks(1, rate);
      const times = cues.map((c) => ({
        start: Math.max(0, snapToFrame(offset + c.start * FLICKS_PER_SECOND, rate)),
        end: Math.max(0, snapToFrame(offset + c.end * FLICKS_PER_SECOND, rate)),
        text: c.text,
      }));
      // Vorhandene Untertitelspur weiterbenutzen, wenn dort für alle Platz ist.
      const from = times[0].start;
      const to = Math.max(...times.map((c) => c.end));
      let track = seq.tracks.find(
        (t) =>
          t.kind === "video" &&
          t.name === trackName &&
          !t.locked &&
          t.clips.every((c) => c.start + c.duration <= from || c.start >= to),
      );
      if (!track) {
        track = addTrack(seq, "video");
        track.name = trackName;
      }
      const target = track;
      const before = target.clips.length;
      times.forEach((c, i) => {
        const next = times[i + 1];
        let end = next ? Math.min(c.end, next.start) : c.end;
        if (end - c.start < frame) end = c.start + frame;
        // Nach dem Kürzen kann der Nächste trotzdem früher anfangen (gleiche Startzeit) → ausgelassen.
        const last = target.clips.slice(before).at(-1);
        if (last && c.start < last.start + last.duration) return;
        target.clips.push(subtitleClip(seq, c.start, end - c.start, c.text, style));
      });
      target.clips.sort((a, b) => a.start - b.start);
    },
  };
}

/** Untertitel der Sequenz für den Export: alle Text-Clips, nach Zeit (Sekunden). */
export function subtitleCues(seq: Sequence): Cue[] {
  return seq.tracks
    .filter((t) => t.kind === "video" && !t.hidden)
    .flatMap((t) => t.clips)
    .filter((c) => isTextClip(c) && c.enabled && c.type === "generator")
    .map((c) => {
      const text = c.type === "generator" ? c.params.text?.value : undefined;
      return {
        start: c.start / FLICKS_PER_SECOND,
        end: (c.start + c.duration) / FLICKS_PER_SECOND,
        text: typeof text === "string" ? text : "",
      };
    })
    .filter((c) => c.text.trim() !== "")
    .sort((a, b) => a.start - b.start);
}
