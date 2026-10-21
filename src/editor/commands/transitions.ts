import type { Clip, Sequence, Track, Transition } from "@vx/shared-types";
import { current } from "immer";
import { newEffectInstance } from "../../engine/effects";
import { newId } from "../new-project";
import type { EditCommand } from "../command";
import { FLICKS_PER_SECOND } from "../time";

/** Standarddauer eines neuen Übergangs (wie in gängigen Editoren). */
export const DEFAULT_TRANSITION = FLICKS_PER_SECOND / 2;

const end = (c: Clip) => c.start + c.duration;

/** Ein Schnitt: zwei direkt aneinanderliegende Clips einer Videospur. */
export interface Cut {
  trackId: string;
  from: Clip;
  to: Clip;
  /** Sequenzzeit des Schnitts. */
  at: number;
  transition?: Transition;
}

/** Alle Schnitte der Videospuren (nur Medienclips: Anpassungsclips haben keinen Übergang). */
export function cuts(seq: Sequence): Cut[] {
  const out: Cut[] = [];
  for (const track of seq.tracks) {
    if (track.kind !== "video") continue;
    const clips = track.clips.filter((c) => c.type === "media");
    for (let i = 0; i + 1 < clips.length; i++) {
      const [a, b] = [clips[i], clips[i + 1]];
      if (end(a) !== b.start) continue;
      out.push({
        trackId: track.id,
        from: a,
        to: b,
        at: b.start,
        transition: track.transitions.find((t) => t.fromClipId === a.id && t.toClipId === b.id),
      });
    }
  }
  return out;
}

/** Schnitt am nächsten zu `t` auf einer Spur (Standard: unterste Videospur = Hauptspur). */
export function nearestCut(seq: Sequence, t: number, trackId?: string): Cut | undefined {
  const main = seq.tracks.find((tr) => tr.kind === "video");
  const wanted = trackId ?? main?.id;
  return cuts(seq)
    .filter((c) => c.trackId === wanted)
    .sort((a, b) => Math.abs(a.at - t) - Math.abs(b.at - t))[0];
}

/** Längste erlaubte Dauer: der kürzere der beiden Clips. */
export function maxTransitionDuration(from: Clip, to: Clip): number {
  return Math.min(from.duration, to.duration);
}

/**
 * Übergänge gültig halten (läuft nach JEDEM Befehl, siehe `history.execute`): Ein Übergang gehört
 * zur Schnittkante. Wurde ein Clip geteilt oder ersetzt, wandert er an den Clip, der jetzt an der
 * Kante liegt; gibt es die Kante nicht mehr, entfällt er. Die Dauer bleibt ≤ dem kürzeren Clip.
 */
export function normalizeTransitions(seq: Sequence): void {
  for (const track of seq.tracks) {
    if (track.transitions.length === 0) continue;
    if (track.kind !== "video") {
      track.transitions = [];
      continue;
    }
    const byId = new Map(track.clips.map((c) => [c.id, c]));
    const media = track.clips.filter((c) => c.type === "media");
    const kept: Transition[] = [];
    for (const tr of track.transitions) {
      let a = byId.get(tr.fromClipId);
      let b = byId.get(tr.toClipId);
      if (b && (!a || end(a) !== b.start)) a = media.find((c) => end(c) === b?.start);
      else if (a && (!b || b.start !== end(a))) b = media.find((c) => c.start === end(a as Clip));
      if (!a || !b || a.type !== "media" || b.type !== "media" || end(a) !== b.start) continue;
      if (kept.some((k) => k.fromClipId === a.id && k.toClipId === b.id)) continue;
      if (tr.fromClipId !== a.id) tr.fromClipId = a.id;
      if (tr.toClipId !== b.id) tr.toClipId = b.id;
      const max = maxTransitionDuration(a, b);
      if (tr.duration > max) tr.duration = max;
      kept.push(tr);
    }
    if (kept.length !== track.transitions.length) track.transitions = kept;
  }
}

function trackOf(seq: Sequence, trackId: string): Track | undefined {
  return seq.tracks.find((t) => t.id === trackId && !t.locked);
}

/**
 * Übergang auf einen Schnitt legen (ersetzt einen vorhandenen; dessen Dauer bleibt). `duration`
 * wird auf die beiden Clips begrenzt.
 */
export function setTransition(
  sequenceId: string,
  trackId: string,
  fromClipId: string,
  toClipId: string,
  effectId: string,
  duration = DEFAULT_TRANSITION,
): EditCommand {
  return {
    labelKey: "commands.setTransition",
    apply(draft) {
      const seq = draft.sequences[sequenceId] as Sequence | undefined;
      const track = seq && trackOf(seq, trackId);
      if (!track) return;
      const a = track.clips.find((c) => c.id === fromClipId);
      const b = track.clips.find((c) => c.id === toClipId);
      if (!a || !b || end(a) !== b.start) return;
      const existing = track.transitions.find(
        (t) => t.fromClipId === fromClipId && t.toClipId === toClipId,
      );
      if (existing) {
        if (existing.effect.effectId !== effectId) existing.effect = newEffectInstance(effectId);
        return;
      }
      track.transitions.push({
        id: newId("tr"),
        fromClipId,
        toClipId,
        duration: Math.min(duration, maxTransitionDuration(a, b)),
        alignment: "center",
        effect: newEffectInstance(effectId),
      });
    },
  };
}

/** Denselben Übergang (Art + Dauer) auf alle Schnitte der Spur legen. */
export function applyTransitionToTrack(sequenceId: string, transitionId: string): EditCommand {
  return {
    labelKey: "commands.applyTransitionAll",
    apply(draft) {
      const seq = draft.sequences[sequenceId] as Sequence | undefined;
      if (!seq) return;
      const track = seq.tracks.find((t) => t.transitions.some((tr) => tr.id === transitionId));
      const source = track?.transitions.find((tr) => tr.id === transitionId);
      if (!track || !source || track.locked) return;
      for (const cut of cuts(seq).filter((c) => c.trackId === track.id)) {
        const max = maxTransitionDuration(cut.from, cut.to);
        const existing = track.transitions.find(
          (t) => t.fromClipId === cut.from.id && t.toClipId === cut.to.id,
        );
        if (existing === source) continue;
        const effect = { ...structuredClone(current(source.effect)), id: newId("e") };
        if (existing) {
          existing.effect = effect;
          existing.duration = Math.min(source.duration, max);
          existing.alignment = source.alignment;
        } else {
          track.transitions.push({
            id: newId("tr"),
            fromClipId: cut.from.id,
            toClipId: cut.to.id,
            duration: Math.min(source.duration, max),
            alignment: source.alignment,
            effect,
          });
        }
      }
    },
  };
}

export function removeTransition(sequenceId: string, transitionId: string): EditCommand {
  return {
    labelKey: "commands.removeTransition",
    apply(draft) {
      const seq = draft.sequences[sequenceId] as Sequence | undefined;
      for (const track of seq?.tracks ?? []) {
        if (track.locked) continue;
        const i = track.transitions.findIndex((t) => t.id === transitionId);
        if (i >= 0) track.transitions.splice(i, 1);
      }
    },
  };
}

/** Dauer (Flicks) bzw. Parameter eines Übergangs; `gesture` fasst ein Ziehen zusammen. */
export function updateTransition(
  sequenceId: string,
  transitionId: string,
  change: { duration?: number; params?: Record<string, unknown> },
  gesture?: string,
): EditCommand {
  return {
    labelKey: "commands.updateTransition",
    mergeKey: gesture === undefined ? undefined : `transition:${transitionId}:${gesture}`,
    apply(draft) {
      const seq = draft.sequences[sequenceId] as Sequence | undefined;
      for (const track of seq?.tracks ?? []) {
        if (track.locked) continue;
        const tr = track.transitions.find((t) => t.id === transitionId);
        if (!tr) continue;
        if (change.duration !== undefined) {
          const a = track.clips.find((c) => c.id === tr.fromClipId);
          const b = track.clips.find((c) => c.id === tr.toClipId);
          const max = a && b ? maxTransitionDuration(a, b) : change.duration;
          tr.duration = Math.max(1, Math.min(Math.round(change.duration), max));
        }
        for (const [name, value] of Object.entries(change.params ?? {})) {
          tr.effect.params[name] = { ...tr.effect.params[name], value: value as never };
        }
      }
    },
  };
}
