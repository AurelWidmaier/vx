import { useUi } from "../app/ui-store";
import { insertStickerClip, isStickerClip } from "./commands/timeline";
import { setGeneratorParams } from "./commands/params";
import { newId } from "./new-project";
import { selectRootSequence, useEditor } from "./store";
import { FLICKS_PER_SECOND } from "./time";
import { useTransport } from "./transport";

/** Länge eines neuen Sticker-Clips. */
const STICKER_SECONDS = 3;

/**
 * Sticker aus dem Browser anwenden: Ist genau ein Sticker-Clip ausgewählt, bekommt er das neue
 * Motiv; sonst entsteht ein neuer Sticker-Clip am Abspielkopf, der ausgewählt wird.
 */
export function applySticker(stickerId: string): void {
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const selected = useUi.getState().selectedClips;
  const stickers = seq.tracks
    .flatMap((t) => t.clips)
    .filter((c) => selected.includes(c.id) && isStickerClip(c));
  if (stickers.length === 1) {
    dispatch(setGeneratorParams(seq.id, stickers[0].id, { sticker: stickerId }));
    return;
  }
  const id = newId("c");
  dispatch(
    insertStickerClip(
      seq.id,
      useTransport.getState().playhead,
      STICKER_SECONDS * FLICKS_PER_SECOND,
      id,
      stickerId,
    ),
  );
  useUi.getState().setSelectedClips([id]);
}
