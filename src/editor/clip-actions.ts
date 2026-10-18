import { useUi } from "../app/ui-store";
import {
  deleteClips,
  extractAudio,
  hasEmbeddedAudio,
  restoreAudio,
  splitClips,
} from "./commands/clips";
import { useEditor } from "./store";
import { useTransport } from "./transport";

/** Auswahl ohne IDs, die es (z. B. nach Undo) nicht mehr gibt. */
export function liveSelection(): string[] {
  const { project } = useEditor.getState();
  const existing = new Set(
    Object.values(project.sequences).flatMap((s) =>
      s.tracks.flatMap((t) => t.clips.map((c) => c.id)),
    ),
  );
  return useUi.getState().selectedClips.filter((id) => existing.has(id));
}

export function splitAtPlayhead(): void {
  const { project, dispatch } = useEditor.getState();
  dispatch(splitClips(project.rootSequenceId, liveSelection(), useTransport.getState().playhead));
}

export function deleteSelectedClips(ripple: boolean): boolean {
  const ids = liveSelection();
  if (ids.length === 0) return false;
  const { project, dispatch } = useEditor.getState();
  dispatch(deleteClips(project.rootSequenceId, ids, ripple, useUi.getState().magnetic));
  useUi.getState().setSelectedClips([]);
  return true;
}

/** Ton der Auswahl extrahieren bzw. (wenn schon getrennt) wiederherstellen. */
export function toggleAudioExtraction(): boolean {
  const ids = liveSelection();
  if (ids.length === 0) return false;
  const { project, dispatch } = useEditor.getState();
  const seq = project.sequences[project.rootSequenceId];
  dispatch(
    hasEmbeddedAudio(seq, ids)
      ? extractAudio(project.rootSequenceId, ids)
      : restoreAudio(project.rootSequenceId, ids),
  );
  return true;
}
