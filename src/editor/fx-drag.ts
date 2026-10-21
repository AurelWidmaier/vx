import { create } from "zustand";
import { useUi } from "../app/ui-store";
import { addClipEffect, canHoldImageEffect } from "./commands/fx";
import { applyImageEffect } from "./fx-actions";
import { selectRootSequence, useEditor } from "./store";

/**
 * Bildeffekt aus dem Asset-Browser auf einen Clip ziehen (Pointer-Events wie beim Übergang).
 * Loslassen über einem Video-/Bildclip legt den Effekt auf diesen Clip; ein Klick ohne Ziehen
 * legt wie bisher einen Effekt-Clip an.
 */
interface FxDragState {
  effectId: string | null;
  label: string;
  x: number;
  y: number;
  /** Clip unter dem Zeiger, der den Effekt bekommen kann. */
  clipId: string | null;
}

export const useFxDrag = create<FxDragState>()(() => ({
  effectId: null,
  label: "",
  x: 0,
  y: 0,
  clipId: null,
}));

const DRAG_THRESHOLD = 4;

function clipUnder(x: number, y: number): string | null {
  const id = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-clip-id]")
    ?.dataset.clipId;
  if (!id) return null;
  const clip = selectRootSequence(useEditor.getState())
    .tracks.filter((t) => !t.locked)
    .flatMap((t) => t.clips)
    .find((c) => c.id === id);
  return clip && canHoldImageEffect(clip) ? clip.id : null;
}

/** Am `pointerdown` einer Effekt-Kachel aufrufen. */
export function beginFxDrag(effectId: string, label: string, e: PointerEvent): void {
  if (e.button !== 0) return;
  const startX = e.clientX;
  const startY = e.clientY;
  let dragging = false;
  const onMove = (ev: PointerEvent) => {
    if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
    dragging = true;
    useFxDrag.setState({
      effectId,
      label,
      x: ev.clientX,
      y: ev.clientY,
      clipId: clipUnder(ev.clientX, ev.clientY),
    });
  };
  const finish = (ev: PointerEvent | null) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("keydown", onKey);
    useFxDrag.setState({ effectId: null, clipId: null });
    if (!ev) return;
    if (!dragging) {
      applyImageEffect(effectId);
      return;
    }
    const clipId = clipUnder(ev.clientX, ev.clientY);
    if (!clipId) return;
    const { project, dispatch } = useEditor.getState();
    dispatch(addClipEffect(project.rootSequenceId, [clipId], effectId));
    useUi.getState().setSelectedClips([clipId]);
  };
  const onUp = (ev: PointerEvent) => finish(ev);
  // Esc bricht nur das laufende Ziehen ab (wie beim Übergang).
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") finish(null);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("keydown", onKey);
}
