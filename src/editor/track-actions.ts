import type { Track, TrackKind } from "@vx/shared-types";
import { registry } from "../app/commands/registry";
import { useUi } from "../app/ui-store";
import { mainTrack } from "./commands/timeline";
import {
  addEmptyTrack,
  canDeleteTrack,
  deleteTrack,
  setTrackFlag,
  type TrackFlag,
} from "./commands/tracks";
import { selectRootSequence, useEditor } from "./store";

/**
 * Spurkopf-Knöpfe und das „…“-Menü rufen Befehle der Registry auf (Regel 15). Die betroffene Spur
 * steht dafür in `useUi.targetTrack`; ohne Angabe gilt die Hauptspur.
 */
export function runOnTrack(commandId: string, trackId: string): void {
  useUi.getState().setTargetTrack(trackId);
  registry.execute(commandId, useUi.getState().focusArea);
}

export function targetTrack(): Track | undefined {
  const seq = selectRootSequence(useEditor.getState());
  const id = useUi.getState().targetTrack;
  return seq.tracks.find((t) => t.id === id) ?? mainTrack(seq);
}

export function toggleTrackFlag(flag: TrackFlag): void {
  const track = targetTrack();
  if (!track) return;
  const { project, dispatch } = useEditor.getState();
  dispatch(setTrackFlag(project.rootSequenceId, track.id, flag, !track[flag]));
}

export function addTrackOfKind(kind: TrackKind): void {
  const { project, dispatch } = useEditor.getState();
  dispatch(addEmptyTrack(project.rootSequenceId, kind));
}

export function canDeleteTarget(): boolean {
  const track = targetTrack();
  return (
    track !== undefined &&
    canDeleteTrack(track, mainTrack(selectRootSequence(useEditor.getState())))
  );
}

export function deleteTargetTrack(): void {
  const track = targetTrack();
  if (!track) return;
  const { project, dispatch } = useEditor.getState();
  dispatch(deleteTrack(project.rootSequenceId, track.id));
}
