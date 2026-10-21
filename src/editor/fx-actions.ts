import { useUi } from "../app/ui-store";
import { insertEffectClip, isFxClip, replaceClipEffect } from "./commands/timeline";
import { newId } from "./new-project";
import { selectRootSequence, useEditor } from "./store";
import { FLICKS_PER_SECOND } from "./time";
import { useTransport } from "./transport";

/** Länge eines neuen Effekt-Clips. */
const EFFECT_SECONDS = 3;

/**
 * Effekt aus dem Browser anwenden: Sind Effekt-Clips ausgewählt, bekommen sie diesen Effekt
 * (ersetzen); sonst entsteht ein neuer Effekt-Clip am Abspielkopf, der ausgewählt wird.
 */
export function applyImageEffect(effectId: string): void {
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const selected = useUi.getState().selectedClips;
  const fxClips = seq.tracks
    .flatMap((t) => t.clips)
    .filter((c) => selected.includes(c.id) && isFxClip(c))
    .map((c) => c.id);
  if (fxClips.length > 0) {
    dispatch(replaceClipEffect(seq.id, fxClips, effectId));
    return;
  }
  const id = newId("c");
  dispatch(
    insertEffectClip(
      seq.id,
      useTransport.getState().playhead,
      EFFECT_SECONDS * FLICKS_PER_SECOND,
      id,
      effectId,
    ),
  );
  useUi.getState().setSelectedClips([id]);
}
