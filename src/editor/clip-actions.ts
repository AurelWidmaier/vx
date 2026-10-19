import { useUi } from "../app/ui-store";
import {
  cutTargets,
  deleteClips,
  deleteSide,
  allReversed,
  extractAudio,
  freezeFrame,
  freezeTarget,
  hasEmbeddedAudio,
  restoreAudio,
  splitAll,
  splitClips,
  toggleClipsEnabled,
  toggleReverse,
  withLinked,
} from "./commands/clips";
import { clipEnd } from "./commands/timeline";
import { selectRootSequence, useEditor } from "./store";
import { snapToFrame } from "./time";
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
  const { playhead } = useTransport.getState();
  dispatch(splitClips(project.rootSequenceId, liveSelection(), playhead, useUi.getState().linked));
}

/** Teilen-Werkzeug: genau diesen Clip (mit Partnern) an der Klickstelle schneiden – stufenlos. */
export function splitClipAt(clipId: string, at: number): void {
  const { project, dispatch } = useEditor.getState();
  dispatch(splitClips(project.rootSequenceId, [clipId], at, useUi.getState().linked, true));
}

/** „Alle trennen“: alle Clips unter dem Abspielkopf. */
export function splitAllAtPlayhead(): void {
  const { project, dispatch } = useEditor.getState();
  dispatch(splitAll(project.rootSequenceId, useTransport.getState().playhead));
}

/**
 * Q/W: Teil links bzw. rechts vom Kopf löschen. Nach „links“ steht der Kopf am Anfang des gekürzten
 * Clips – also wieder genau an der Schnittstelle, die nach links gerückt ist.
 */
export function deleteSideAtPlayhead(side: "left" | "right"): boolean {
  const { project, dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const t = snapToFrame(useTransport.getState().playhead, seq.format.frameRate);
  const { magnetic, linked } = useUi.getState();
  const ids = cutTargets(seq, liveSelection(), t, linked);
  if (ids.length === 0) return false;
  const targets = seq.tracks.flatMap((tr) => tr.clips.filter((c) => ids.includes(c.id)));
  dispatch(deleteSide(project.rootSequenceId, liveSelection(), t, side, magnetic, linked));
  if (side === "left") {
    useTransport.getState().setPlayhead(Math.min(...targets.map((c) => c.start)));
  }
  return true;
}

/** `[` / `]`: alle Clips, die links bzw. rechts vom Kopf liegen oder ihn überdecken. */
export function selectSideOfPlayhead(side: "left" | "right"): void {
  const seq = selectRootSequence(useEditor.getState());
  const t = useTransport.getState().playhead;
  const ids = seq.tracks
    .filter((tr) => !tr.locked)
    .flatMap((tr) => tr.clips)
    .filter((c) => (side === "left" ? c.start < t : clipEnd(c) > t))
    .map((c) => c.id);
  useUi.getState().setSelectedClips(withLinked(seq, ids, useUi.getState().linked));
}

/** V: Auswahl aktivieren/deaktivieren. */
export function toggleSelectedClipsEnabled(): boolean {
  const ids = liveSelection();
  if (ids.length === 0) return false;
  const { project, dispatch } = useEditor.getState();
  dispatch(toggleClipsEnabled(project.rootSequenceId, ids));
  return true;
}

export function deleteSelectedClips(ripple: boolean): boolean {
  const ids = liveSelection();
  if (ids.length === 0) return false;
  const { project, dispatch } = useEditor.getState();
  const { magnetic, linked } = useUi.getState();
  dispatch(deleteClips(project.rootSequenceId, ids, ripple, magnetic, linked));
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

/** Einfrieren am Abspielkopf möglich (gewählter Videoclip bzw. Hauptspur unter dem Kopf)? */
export function canFreezeAtPlayhead(): boolean {
  const seq = selectRootSequence(useEditor.getState());
  return freezeTarget(seq, liveSelection(), useTransport.getState().playhead) !== null;
}

/** Standbild am Abspielkopf einfügen und auswählen. */
export function freezeAtPlayhead(): void {
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const at = useTransport.getState().playhead;
  const id = freezeTarget(seq, liveSelection(), at);
  if (!id) return;
  const { command, freezeId } = freezeFrame(seq.id, id, at, useUi.getState().magnetic);
  dispatch(command);
  useUi.getState().setSelectedClips([freezeId]);
}

/** Auswahl enthält umkehrbare Clips (Medien mit Quelle, keine Standbilder)? */
export function canReverseSelection(): boolean {
  const { project } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const ids = new Set(liveSelection());
  return seq.tracks.some((t) =>
    t.clips.some(
      (c) =>
        ids.has(c.id) &&
        c.type === "media" &&
        c.timeMap.kind !== "freeze" &&
        project.media[c.mediaId]?.kind !== "image",
    ),
  );
}

export function selectionReversed(): boolean {
  const { project } = useEditor.getState();
  return allReversed(project, selectRootSequence(useEditor.getState()), liveSelection());
}

export function reverseSelection(): void {
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  dispatch(toggleReverse(seq.id, liveSelection()));
}
