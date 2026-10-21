import { useUi } from "../app/ui-store";
import { liveSelection } from "./clip-actions";
import {
  cuts,
  nearestCut,
  removeTransition,
  setTransition,
  type Cut,
} from "./commands/transitions";
import { selectRootSequence, useEditor } from "./store";
import { useTransport } from "./transport";

/**
 * Schnitt, auf den ein Übergang aus dem Asset-Browser kommt: am Ende des gewählten Videoclips
 * (sonst an seinem Anfang), ohne Auswahl der Schnitt der Hauptspur, der dem Abspielkopf am
 * nächsten liegt.
 */
export function transitionTargetCut(): Cut | undefined {
  const seq = selectRootSequence(useEditor.getState());
  const selected = new Set(liveSelection());
  const all = cuts(seq);
  const fromSelection =
    all.find((c) => selected.has(c.from.id)) ?? all.find((c) => selected.has(c.to.id));
  return fromSelection ?? nearestCut(seq, useTransport.getState().playhead);
}

export const hasCuts = () => cuts(selectRootSequence(useEditor.getState())).length > 0;

/** Übergang auf den Zielschnitt legen und auswählen (Inspector zeigt ihn). */
export function applyTransition(effectId: string): void {
  const cut = transitionTargetCut();
  if (!cut) return;
  const { project, dispatch } = useEditor.getState();
  dispatch(setTransition(project.rootSequenceId, cut.trackId, cut.from.id, cut.to.id, effectId));
  const tr = cuts(selectRootSequence(useEditor.getState())).find(
    (c) => c.from.id === cut.from.id && c.to.id === cut.to.id,
  )?.transition;
  if (tr) useUi.getState().setSelectedTransition(tr.id);
}

/** Ausgewählten Übergang entfernen; `false`, wenn keiner ausgewählt ist. */
export function removeSelectedTransition(): boolean {
  const id = useUi.getState().selectedTransition;
  if (!id) return false;
  const { project, dispatch } = useEditor.getState();
  dispatch(removeTransition(project.rootSequenceId, id));
  useUi.getState().setSelectedTransition(null);
  return true;
}
