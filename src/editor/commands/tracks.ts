import type { Track, TrackKind } from "@vx/shared-types";
import type { EditCommand } from "../command";
import { addTrack, clipEnd, freeTrack, mainTrack } from "./timeline";

export type TrackFlag = "locked" | "hidden" | "muted";

/** Spur sperren, ausblenden oder stumm schalten (Spurkopf). */
export function setTrackFlag(
  sequenceId: string,
  trackId: string,
  flag: TrackFlag,
  value: boolean,
): EditCommand {
  return {
    labelKey: `commands.track.${flag}`,
    apply(draft) {
      const track = draft.sequences[sequenceId]?.tracks.find((t) => t.id === trackId);
      if (track && track[flag] !== value) track[flag] = value;
    },
  };
}

/** Umbenennen; Tippen im Feld ist ein Undo-Schritt (Geste endet mit `endGesture()`). */
export function renameTrack(sequenceId: string, trackId: string, name: string): EditCommand {
  return {
    labelKey: "commands.track.rename",
    mergeKey: `track:${trackId}:name`,
    apply(draft) {
      const track = draft.sequences[sequenceId]?.tracks.find((t) => t.id === trackId);
      const trimmed = name.trim();
      if (track && trimmed && track.name !== trimmed) track.name = trimmed;
    },
  };
}

/** Neue, leere Spur (Video oben, Audio unten). */
export function addEmptyTrack(sequenceId: string, kind: TrackKind): EditCommand {
  return {
    labelKey: "commands.track.add",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (seq) addTrack(seq, kind);
    },
  };
}

/** Darf die Spur gelöscht werden? Nicht die Hauptspur und keine gesperrte. */
export function canDeleteTrack(track: Track, main: Track | undefined): boolean {
  return track !== main && !track.locked;
}

/**
 * Spur samt Clips löschen. Eingebetteter Ton von Videoclips auf gelöschten Videospuren geht mit;
 * eingebetteter Ton, dessen Video woanders liegt, zieht auf eine andere Audiospur um (sonst wäre
 * das Video plötzlich stumm).
 */
export function deleteTrack(sequenceId: string, trackId: string): EditCommand {
  return {
    labelKey: "commands.track.delete",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      const track = seq?.tracks.find((t) => t.id === trackId);
      if (!seq || !track || !canDeleteTrack(track, mainTrack(seq))) return;
      const goneGroups = new Set(
        track.kind === "video"
          ? track.clips.flatMap((c) => (c.linkGroup ? [c.linkGroup] : []))
          : [],
      );
      const keep =
        track.kind === "audio" ? track.clips.filter((c) => c.type === "media" && c.embedded) : [];
      seq.tracks.splice(seq.tracks.indexOf(track), 1);
      // Eingebetteter Ton der gelöschten Videoclips entfällt.
      for (const t of seq.tracks) {
        t.clips = t.clips.filter(
          (c) => !(c.type === "media" && c.embedded && c.linkGroup && goneGroups.has(c.linkGroup)),
        );
      }
      for (const clip of keep) {
        const target = freeTrack(seq, "audio", clip.start, clipEnd(clip));
        target.clips.push(clip);
        target.clips.sort((a, b) => a.start - b.start);
      }
    },
  };
}
