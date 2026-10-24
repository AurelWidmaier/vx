import type { Clip, ProjectFile, Sequence } from "@vx/shared-types";
import { audioMuted } from "./commands/timeline";
import type { Cue } from "./srt";
import { clipLocalAt, sourceSpan } from "./timemap";
import { FLICKS_PER_SECOND } from "./time";

/**
 * Automatische Untertitel aus einem Transkript (whisper, Wörter mit Quellzeit). Rein rechnerisch –
 * Transkribieren und Einfügen machen die Aufrufer (KI-Werkzeug, Knopf im Untertitel-Reiter).
 */

export interface Word {
  start: number;
  end: number;
  text: string;
  p: number;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  words: Word[];
}

export interface Transcript {
  language: string;
  segments: TranscriptSegment[];
}

export interface CueOptions {
  /** Höchstens so viele Zeichen je Untertitel (Hochformat: kurz halten). */
  maxChars: number;
  /** Längste Anzeigedauer in Sekunden. */
  maxDuration: number;
  /** Ab dieser Pause zwischen Wörtern beginnt ein neuer Untertitel. */
  pause: number;
}

export const DEFAULT_CUE_OPTIONS: CueOptions = { maxChars: 32, maxDuration: 3.5, pause: 0.6 };

/**
 * Wie viele Zeichen in eine Zeile passen: Schriftgröße in px einer 1080 px hohen Fläche (wie
 * `core.text`), mittlere Zeichenbreite ≈ 0,58 × Schriftgröße, 88 % der Bildbreite nutzbar.
 * Untertitel brechen nicht um – zu lange Zeilen liefen sonst aus dem Bild.
 */
export function fitChars(width: number, height: number, fontSize: number): number {
  const px = (fontSize * height) / 1080;
  return Math.max(8, Math.floor((0.88 * width) / (0.58 * px)));
}

const endsSentence = (text: string) => /[.!?…]["»”']?$/.test(text);

/** Wörter (Timeline-Sekunden, sortiert) zu Untertiteln gruppieren. */
export function wordsToCues(words: readonly Word[], opts: CueOptions = DEFAULT_CUE_OPTIONS): Cue[] {
  const cues: Cue[] = [];
  let current: Word[] = [];
  const flush = () => {
    if (current.length === 0) return;
    cues.push({
      start: current[0].start,
      end: current[current.length - 1].end,
      text: current.map((w) => w.text).join(" "),
    });
    current = [];
  };
  for (const w of words) {
    const last = current.at(-1);
    if (last) {
      const text = [...current, w].map((x) => x.text).join(" ");
      const tooLong = text.length > opts.maxChars;
      const tooSlow = w.end - current[0].start > opts.maxDuration;
      const gap = w.start - last.end >= opts.pause;
      if (tooLong || tooSlow || gap || endsSentence(last.text)) flush();
    }
    current.push(w);
  }
  flush();
  // Ein Untertitel bleibt bis kurz vor dem nächsten stehen (ruhiger zu lesen), höchstens 0,5 s länger.
  for (let i = 0; i < cues.length; i++) {
    const next = cues[i + 1]?.start ?? Infinity;
    cues[i].end = Math.max(cues[i].end, Math.min(cues[i].end + 0.5, next));
  }
  return cues;
}

/** Kann der Ton dieses Clips untertitelt werden? (Medienclip mit Ton, hörbar, vorwärts, kein Standbild) */
export function captionable(seq: Sequence, clip: Clip, project: ProjectFile): boolean {
  if (clip.type !== "media" || !clip.enabled || clip.stream !== "audio") return false;
  if (clip.reversed || clip.timeMap.kind === "freeze") return false;
  const track = seq.tracks.find((t) => t.clips.includes(clip));
  if (!track || audioMuted(seq, track, clip)) return false;
  return project.media[clip.mediaId]?.info.audio !== undefined;
}

/**
 * Wörter eines Transkripts, die im Clip zu hören sind, in Timeline-Sekunden – über dieselbe
 * Zeitabbildung wie die Wiedergabe (Tempo, Kurven). Wörter, die nur halb im Clip liegen, entfallen.
 */
export function wordsOnTimeline(clip: Clip, transcript: Transcript): Word[] {
  if (clip.type !== "media") return [];
  const from = clip.sourceIn / FLICKS_PER_SECOND;
  const to = (clip.sourceIn + sourceSpan(clip.timeMap, clip.duration)) / FLICKS_PER_SECOND;
  const toTimeline = (s: number) =>
    (clip.start + clipLocalAt(clip, Math.round(s * FLICKS_PER_SECOND))) / FLICKS_PER_SECOND;
  return transcript.segments
    .flatMap((s) => s.words)
    .filter((w) => w.start >= from - 0.02 && w.end <= to + 0.02)
    .map((w) => ({
      ...w,
      start: round3(toTimeline(Math.max(w.start, from))),
      end: round3(toTimeline(Math.min(w.end, to))),
    }));
}

const round3 = (t: number) => Math.round(t * 1000) / 1000;
