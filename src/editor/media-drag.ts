import { create } from "zustand";
import { useUi } from "../app/ui-store";
import { startEdgeAutoScroll } from "../ui/edge-auto-scroll";
import { insertMediaClip } from "./commands/timeline";
import { useEditor } from "./store";

/**
 * Ziehen von Medien aus dem Pool in die Timeline – mit Pointer-Events statt HTML5-Drag&Drop
 * (das belegt Tauri für Datei-Drops aus dem Explorer). Die Timeline wird nur über
 * DOM-Attribute gefunden, damit Pool und Timeline nichts voneinander importieren:
 * - `data-timeline-lanes` + `data-px-per-second` auf dem Container der Spuren,
 * - `data-track-id` auf jeder Spur (leer = Bereich für eine neue Spur),
 * - `data-timeline-scroll` + `data-lane-left` auf dem Scrollbereich (Auto-Scroll am Rand).
 */
export interface DropTarget {
  trackId: string | null;
  /** Zeit unter dem Mauszeiger in Flicks. */
  at: number;
}

interface MediaDragState {
  mediaId: string | null;
  x: number;
  y: number;
  target: DropTarget | null;
}

export const useMediaDrag = create<MediaDragState>()(() => ({
  mediaId: null,
  x: 0,
  y: 0,
  target: null,
}));

/** Wie weit sich die Maus bewegen muss, bevor aus einem Klick ein Ziehen wird. */
const DRAG_THRESHOLD = 4;

function findTarget(x: number, y: number): DropTarget | null {
  const el = document.elementFromPoint(x, y);
  const lanes = el?.closest<HTMLElement>("[data-timeline-lanes]");
  if (!el || !lanes) return null;
  const pxPerSecond = Number(lanes.dataset.pxPerSecond);
  const lane = el.closest<HTMLElement>("[data-track-id]");
  const left = (lane ?? lanes).getBoundingClientRect().left;
  const seconds = Math.max(0, (x - left) / pxPerSecond);
  return { trackId: lane?.dataset.trackId || null, at: Math.round(seconds * 705_600_000) };
}

/** Am `pointerdown` einer Medienkachel aufrufen. */
export function beginMediaDrag(mediaId: string, e: PointerEvent): void {
  if (e.button !== 0) return;
  const startX = e.clientX;
  const startY = e.clientY;
  let dragging = false;
  let last = { x: startX, y: startY };
  const show = () =>
    useMediaDrag.setState({ mediaId, x: last.x, y: last.y, target: findTarget(last.x, last.y) });
  const scroller = document.querySelector<HTMLElement>("[data-timeline-scroll]");
  const autoScroll = scroller
    ? startEdgeAutoScroll(scroller, Number(scroller.dataset.laneLeft ?? 0), show)
    : null;

  const onMove = (ev: PointerEvent) => {
    if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
    dragging = true;
    last = { x: ev.clientX, y: ev.clientY };
    show();
    autoScroll?.update(ev.clientX, ev.clientY);
  };
  const finish = (ev: PointerEvent, cancelled: boolean) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey);
    autoScroll?.stop();
    const target = dragging && !cancelled ? findTarget(ev.clientX, ev.clientY) : null;
    useMediaDrag.setState({ mediaId: null, target: null });
    if (!target) return;
    const { project, dispatch } = useEditor.getState();
    dispatch(
      insertMediaClip({
        sequenceId: project.rootSequenceId,
        mediaId,
        trackId: target.trackId,
        at: target.at,
        magnetic: useUi.getState().magnetic,
      }),
    );
  };
  const onUp = (ev: PointerEvent) => finish(ev, false);
  const onCancel = (ev: PointerEvent) => finish(ev, true);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") finish(new PointerEvent("pointerup"), true);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey);
}
