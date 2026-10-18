import type { Clip, ParamValue } from "@vx/shared-types";
import { useUi } from "../app/ui-store";
import { coreIfLoaded } from "../engine/core";
import { paramSpec } from "../engine/effects";
import { evaluateParam } from "../engine/params";
import { liveSelection } from "./clip-actions";
import { sequenceToClipMarker } from "./commands/markers";
import { addClipKeyframes } from "./commands/params";
import { clipEnd, mainTrack } from "./commands/timeline";
import { selectRootSequence, useEditor } from "./store";
import { useTransport } from "./transport";

/** Welche Parameter „Keyframe hinzufügen“ erfasst: die Grundwerte des Clips (wie im Inspector). */
const KEY_PARAMS: Record<"video" | "audio", { effectId: string; names: string[] }[]> = {
  video: [
    { effectId: "core.transform", names: ["scale", "position", "rotation"] },
    { effectId: "core.opacity", names: ["opacity"] },
  ],
  audio: [{ effectId: "core.volume", names: ["gainDb"] }],
};

/**
 * Keyframes zur Sequenzzeit `t` auf die Clips setzen (aktuelle Werte, ausgewertet wie in Vorschau
 * und Export). Ohne Angabe: ausgewählte Clips unter `t`, sonst der Hauptspur-Clip darunter.
 */
export function addKeyframesAt(t: number, clipIds?: string[]): boolean {
  const seq = selectRootSequence(useEditor.getState());
  const under = (c: Clip) => c.start <= t && t < clipEnd(c);
  const visible = (c: Clip) => c.type === "media" && c.embedded !== true;
  const all = seq.tracks.filter((tr) => !tr.locked).flatMap((tr) => tr.clips);
  const wanted = new Set(clipIds ?? liveSelection());
  let clips = all.filter((c) => wanted.has(c.id) && visible(c) && under(c));
  if (clips.length === 0 && clipIds === undefined) {
    clips = (mainTrack(seq)?.clips ?? []).filter(under);
  }
  if (clips.length === 0) return false;
  const core = coreIfLoaded();
  const entries = clips.map((clip) => {
    const at = sequenceToClipMarker(clip, t);
    const kind = clip.type === "media" && clip.stream === "audio" ? "audio" : "video";
    const values: Record<string, Record<string, ParamValue>> = {};
    for (const { effectId, names } of KEY_PARAMS[kind]) {
      const effect = clip.effects.find((e) => e.effectId === effectId);
      values[effectId] = Object.fromEntries(
        names.map((n) => [
          n,
          evaluateParam(core, effect?.params[n], paramSpec(effectId, n).default, at),
        ]),
      );
    }
    return { clipId: clip.id, at, values };
  });
  const { project, dispatch } = useEditor.getState();
  dispatch(addClipKeyframes(project.rootSequenceId, entries));
  return true;
}

/** Umschalt+Alt+K: Keyframe am Abspielkopf. */
export function addKeyframesAtPlayhead(): boolean {
  return addKeyframesAt(useTransport.getState().playhead);
}

/** Alt+K: Keyframe-Rauten auf den Clips ein-/ausblenden. */
export function toggleKeyframeDisplay(): void {
  useUi.getState().setShowKeyframes(!useUi.getState().showKeyframes);
}
