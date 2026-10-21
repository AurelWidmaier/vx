import { create } from "zustand";
import { useUi } from "../app/ui-store";
import { cuts, setTransition, type Cut } from "./commands/transitions";
import { selectRootSequence, useEditor } from "./store";
import { applyTransition } from "./transition-actions";

/**
 * Übergang aus dem Asset-Browser auf einen Schnitt ziehen (Pointer-Events wie beim Medien-Ziehen,
 * Timeline über `data-timeline-lanes`/`data-track-id` gefunden). Ein Klick ohne Ziehen legt den
 * Übergang wie bisher auf den Schnitt am gewählten Clip bzw. am Abspielkopf.
 */
interface TransitionDragState {
  effectId: string | null;
  label: string;
  x: number;
  y: number;
  /** Schnitt unter dem Zeiger (Ziel beim Loslassen). */
  cut: { trackId: string; at: number } | null;
}

export const useTransitionDrag = create<TransitionDragState>()(() => ({
  effectId: null,
  label: "",
  x: 0,
  y: 0,
  cut: null,
}));

const DRAG_THRESHOLD = 4;
/** So nah (Bildschirm-Pixel) muss der Zeiger an einem Schnitt sein. */
const SNAP_PX = 40;
const FLICKS = 705_600_000;

function cutUnder(x: number, y: number): Cut | null {
  const el = document.elementFromPoint(x, y);
  const lanes = el?.closest<HTMLElement>("[data-timeline-lanes]");
  const lane = el?.closest<HTMLElement>("[data-track-id]");
  const trackId = lane?.dataset.trackId;
  if (!lanes || !lane || !trackId) return null;
  const pxPerSecond = Number(lanes.dataset.pxPerSecond);
  const at = ((x - lane.getBoundingClientRect().left) / pxPerSecond) * FLICKS;
  const best = cuts(selectRootSequence(useEditor.getState()))
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
  if (!best) return null;
  return (Math.abs(best.at - at) / FLICKS) * pxPerSecond <= SNAP_PX ? best : null;
}

/** Am `pointerdown` einer Übergangs-Kachel aufrufen. */
export function beginTransitionDrag(effectId: string, label: string, e: PointerEvent): void {
  if (e.button !== 0) return;
  const startX = e.clientX;
  const startY = e.clientY;
  let dragging = false;
  const onMove = (ev: PointerEvent) => {
    if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
    dragging = true;
    const cut = cutUnder(ev.clientX, ev.clientY);
    useTransitionDrag.setState({
      effectId,
      label,
      x: ev.clientX,
      y: ev.clientY,
      cut: cut ? { trackId: cut.trackId, at: cut.at } : null,
    });
  };
  const finish = (ev: PointerEvent | null) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("keydown", onKey);
    useTransitionDrag.setState({ effectId: null, cut: null });
    if (!ev) return;
    if (!dragging) {
      applyTransition(effectId);
      return;
    }
    const cut = cutUnder(ev.clientX, ev.clientY);
    if (!cut) return;
    const { project, dispatch } = useEditor.getState();
    dispatch(setTransition(project.rootSequenceId, cut.trackId, cut.from.id, cut.to.id, effectId));
    const placed = cuts(selectRootSequence(useEditor.getState())).find(
      (c) => c.from.id === cut.from.id && c.to.id === cut.to.id,
    )?.transition;
    if (placed) useUi.getState().setSelectedTransition(placed.id);
  };
  const onUp = (ev: PointerEvent) => finish(ev);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") finish(null);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("keydown", onKey);
}
