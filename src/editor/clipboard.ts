import { create } from "zustand";
import { useUi } from "../app/ui-store";
import { liveSelection, deleteSelectedClips } from "./clip-actions";
import { copyClips, pasteClips, type ClipboardContent } from "./commands/timeline";
import { selectRootSequence, useEditor } from "./store";
import { useTransport } from "./transport";

/**
 * App-Zwischenablage für Clips (nicht die System-Zwischenablage: Clips sind Modelldaten mit
 * Verweisen auf Medien). Bleibt beim Projektwechsel erhalten – Einfügen bringt fehlende Medien mit.
 */
export const useClipboard = create<{ content: ClipboardContent | null }>()(() => ({
  content: null,
}));

export function copySelection(): boolean {
  const { project } = useEditor.getState();
  const content = copyClips(
    selectRootSequence(useEditor.getState()),
    project.media,
    liveSelection(),
  );
  if (!content) return false;
  useClipboard.setState({ content });
  return true;
}

/** Ausschneiden = Kopieren + Löschen (wie Entf; ein Undo-Schritt). */
export function cutSelection(): boolean {
  return copySelection() && deleteSelectedClips(false);
}

/** Am Abspielkopf einfügen; danach ist die Kopie ausgewählt und der Kopf steht an ihrem Ende. */
export function pasteAtPlayhead(): boolean {
  const content = useClipboard.getState().content;
  if (!content) return false;
  const { project, dispatch } = useEditor.getState();
  const { command, clipIds } = pasteClips({
    sequenceId: project.rootSequenceId,
    content,
    at: useTransport.getState().playhead,
    magnetic: useUi.getState().magnetic,
  });
  dispatch(command);
  const pasted = selectRootSequence(useEditor.getState())
    .tracks.flatMap((t) => t.clips)
    .filter((c) => clipIds.includes(c.id));
  if (pasted.length === 0) return false;
  useUi.getState().setSelectedClips(clipIds);
  // So fügt ein zweites Strg+V direkt dahinter ein.
  useTransport.getState().setPlayhead(Math.max(...pasted.map((c) => c.start + c.duration)));
  return true;
}
