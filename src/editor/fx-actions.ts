import { useUi } from "../app/ui-store";
import { addClipEffect, canHoldImageEffect } from "./commands/fx";
import { insertEffectClip, isFxClip, replaceClipEffect } from "./commands/timeline";
import { newId } from "./new-project";
import { selectRootSequence, useEditor } from "./store";
import { FLICKS_PER_SECOND } from "./time";
import { useTransport } from "./transport";

/** Länge eines neuen Effekt-Clips. */
const EFFECT_SECONDS = 3;

/**
 * Effekt aus dem Browser anwenden, je nach Auswahl:
 * - Video-/Bildclips gewählt → der Effekt liegt nur auf diesen Clips (wirkt nur auf ihr Bild,
 *   nicht auf das ganze Format); Clips, die ihn schon haben, bekommen ihn nicht doppelt.
 * - Effekt-Clips gewählt → ihr Effekt wird ersetzt.
 * - nichts gewählt → neuer Effekt-Clip am Abspielkopf (wirkt auf alles darunter).
 */
export function applyImageEffect(effectId: string): void {
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const selected = useUi.getState().selectedClips;
  const clips = seq.tracks
    .filter((t) => !t.locked)
    .flatMap((t) => t.clips)
    .filter((c) => selected.includes(c.id));
  const media = clips
    .filter((c) => canHoldImageEffect(c) && !c.effects.some((e) => e.effectId === effectId))
    .map((c) => c.id);
  if (clips.some(canHoldImageEffect)) {
    if (media.length > 0) dispatch(addClipEffect(seq.id, media, effectId));
    return;
  }
  const fxClips = clips.filter(isFxClip).map((c) => c.id);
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
