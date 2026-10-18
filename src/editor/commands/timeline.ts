import type { Clip, MediaClip, Sequence, Track, TrackKind } from "@vx/shared-types";
import type { EditCommand } from "../command";
import { opacityEffect, transformEffect, volumeEffect } from "../default-effects";
import { newId } from "../new-project";
import { floorToFrame, secondsToFlicks, snapToFrame } from "../time";

/** Standbilder haben keine eigene Dauer; so lang werden sie beim Einfügen. */
export const IMAGE_DEFAULT_DURATION = secondsToFlicks(5);

export const clipEnd = (c: Clip) => c.start + c.duration;

export function sequenceDuration(seq: Sequence): number {
  let end = 0;
  for (const t of seq.tracks) for (const c of t.clips) end = Math.max(end, clipEnd(c));
  return end;
}

/** Hauptspur = unterste Videospur. Auf ihr sind Clips magnetisch (lückenlos, Einfügen schiebt). */
export function mainTrack(seq: Sequence): Track | undefined {
  return seq.tracks.find((t) => t.kind === "video");
}

function isFree(track: Track, start: number, end: number): boolean {
  return track.clips.every((c) => clipEnd(c) <= start || c.start >= end);
}

function sortClips(track: Track): void {
  track.clips.sort((a, b) => a.start - b.start);
}

/** Neue Spur: Video über der obersten Videospur, Audio unter der untersten Audiospur. */
function addTrack(seq: Sequence, kind: TrackKind): Track {
  const count = seq.tracks.filter((t) => t.kind === kind).length;
  const track: Track = {
    id: newId("t"),
    kind,
    name: `${kind === "video" ? "Video" : "Audio"} ${count + 1}`,
    muted: false,
    locked: false,
    hidden: false,
    clips: [],
    transitions: [],
    effects: [],
  };
  const lastOfKind = seq.tracks.map((t) => t.kind).lastIndexOf(kind);
  seq.tracks.splice(lastOfKind === -1 ? seq.tracks.length : lastOfKind + 1, 0, track);
  return track;
}

/** Erste freie Spur der Art (bevorzugt `preferred`), sonst eine neue. */
function freeTrack(seq: Sequence, kind: TrackKind, start: number, end: number, preferred?: Track) {
  if (preferred?.kind === kind && !preferred.locked && isFree(preferred, start, end)) {
    return preferred;
  }
  return (
    seq.tracks.find((t) => t.kind === kind && !t.locked && isFree(t, start, end)) ??
    addTrack(seq, kind)
  );
}

/** Nächstgelegene Clip-Grenze auf der Hauptspur (0, jedes Clip-Ende). Dort wird eingefügt. */
export function magneticInsertPoint(track: Track, at: number): number {
  const bounds = [0, ...track.clips.map(clipEnd)];
  if (!Number.isFinite(at)) return Math.max(...bounds); // „ans Ende“
  return bounds.reduce((best, b) => (Math.abs(b - at) < Math.abs(best - at) ? b : best), 0);
}

/** Verschiebt alle Clips mit Start ≥ `from` auf allen Spuren um `by` (Ripple, synchron). */
function rippleAll(seq: Sequence, from: number, by: number): void {
  for (const t of seq.tracks) {
    for (const c of t.clips) if (c.start >= from) c.start += by;
  }
}

export interface InsertMediaParams {
  sequenceId: string;
  mediaId: string;
  /** Spur unter dem Mauszeiger; `null` = Hauptspur bzw. passende Standardspur. */
  trackId: string | null;
  /** Zeitpunkt unter dem Mauszeiger (Flicks); `Infinity` = ans Ende der Hauptspur. */
  at: number;
  /** Magnetische Hauptspur an/aus (Werkzeugleiste). */
  magnetic: boolean;
}

/**
 * Fügt ein Medium als Clip ein: Bild-Teil auf eine Videospur, Ton-Teil verknüpft auf eine
 * Audiospur. Auf der magnetischen Hauptspur wird an der nächsten Clip-Grenze eingefügt und alles
 * Spätere rückt nach; sonst landet der Clip frei an der Mausposition (bei Belegung auf neuer Spur).
 */
export function insertMediaClip(p: InsertMediaParams): EditCommand {
  return {
    labelKey: "commands.insertClip",
    apply(draft) {
      const seq = draft.sequences[p.sequenceId];
      const asset = draft.media[p.mediaId] as (typeof draft.media)[string] | undefined;
      if (!seq || !asset) return;
      const rate = seq.format.frameRate;

      const hasVideo = asset.kind === "image" || asset.info.video !== undefined;
      const hasAudio = asset.kind !== "image" && asset.info.audio !== undefined;
      const duration =
        asset.kind === "image" ? IMAGE_DEFAULT_DURATION : floorToFrame(asset.info.duration, rate);
      if (duration <= 0 || (!hasVideo && !hasAudio)) return;

      const target = seq.tracks.find((t) => t.id === p.trackId);
      const main = mainTrack(seq);
      const toMain =
        hasVideo && main !== undefined && p.magnetic && (target === undefined || target === main);

      let start: number;
      if (toMain) {
        start = magneticInsertPoint(main, p.at);
        rippleAll(seq, start, duration);
      } else {
        start = Number.isFinite(p.at)
          ? Math.max(0, snapToFrame(p.at, rate))
          : sequenceDuration(seq);
      }
      const end = start + duration;
      const linkGroup = hasVideo && hasAudio ? newId("l") : undefined;

      const base = (stream: "video" | "audio"): MediaClip => ({
        id: newId("c"),
        start,
        duration,
        enabled: true,
        ...(linkGroup ? { linkGroup } : {}),
        effects: stream === "video" ? [transformEffect(), opacityEffect()] : [volumeEffect()],
        markers: [],
        mediaId: asset.id,
        stream,
        sourceIn: 0,
        timeMap: { kind: "constant", speed: 1 },
      });

      if (hasVideo) {
        const track = toMain && main ? main : freeTrack(seq, "video", start, end, target);
        track.clips.push({ type: "media", ...base("video") });
        sortClips(track);
      }
      if (hasAudio) {
        const preferred = target?.kind === "audio" ? target : undefined;
        const track = freeTrack(seq, "audio", start, end, preferred);
        // Ton eines Videos wird im Videoclip angezeigt (ein Clip in der Timeline); reine Audiodateien
        // liegen sichtbar auf ihrer Spur.
        track.clips.push({
          type: "media",
          ...base("audio"),
          ...(hasVideo ? { embedded: true } : {}),
        });
        sortClips(track);
      }
    },
  };
}
