import { useUi } from "../app/ui-store";
import { removeMedia, usedMediaIds } from "./commands/media";
import { useEditor } from "./store";

/** Ausgewählte Medien entfernen – nur unbenutzte; benutzte bleiben ausgewählt. `false` = nichts zu tun. */
export function deleteSelectedMedia(): boolean {
  const { selectedMedia, setSelectedMedia } = useUi.getState();
  if (selectedMedia.length === 0) return false;
  const { project, dispatch } = useEditor.getState();
  const used = usedMediaIds(project);
  dispatch(removeMedia(selectedMedia.filter((id) => !used.has(id))));
  setSelectedMedia(selectedMedia.filter((id) => used.has(id)));
  return true;
}

/** Alle Medien des Projekts auswählen. */
export function selectAllMedia(): void {
  useUi.getState().setSelectedMedia(Object.keys(useEditor.getState().project.media));
}
