import { useUi } from "../app/ui-store";
import { insertMotionClip } from "./commands/timeline";
import { defaultMotionScript } from "./motion";
import { newId } from "./new-project";
import { selectRootSequence, useEditor } from "./store";
import { FLICKS_PER_SECOND } from "./time";
import { useTransport } from "./transport";

/** Länge eines neuen Motion-Clips. */
const MOTION_SECONDS = 4;

/** Motion Graphic mit dem Startskript am Kopf anlegen und auswählen (Inspector zeigt das Skript). */
export function addMotionClip(): void {
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const id = newId("c");
  dispatch(
    insertMotionClip(
      seq.id,
      useTransport.getState().playhead,
      MOTION_SECONDS * FLICKS_PER_SECOND,
      id,
      defaultMotionScript(),
    ),
  );
  useUi.getState().setSelectedClips([id]);
}
