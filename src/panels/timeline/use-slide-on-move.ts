import { useLayoutEffect, useRef, type RefObject } from "react";
import { FLICKS_PER_SECOND } from "../../editor/time";

/** Dauer, in der ein Clip an seinen neuen Platz gleitet (Vorlage: Magnet schließt die Lücke). */
export const SLIDE_MS = 120;
const SLIDE_ID = "vx-slide";

/**
 * Ändert sich der Start eines Clips im Modell (Magnet schließt eine Lücke, Undo, Einfügen …), gleitet
 * er von der alten Lage dorthin, statt zu springen („FLIP“: sofort an die neue Stelle zeichnen,
 * optisch von der alten aus starten). Nicht animiert: der gerade gezogene Clip (er steht beim
 * Loslassen schon richtig), reine Zoom-Änderungen (Start gleich) und „Bewegung reduzieren“.
 */
export function useSlideOnMove(
  ref: RefObject<HTMLElement | null>,
  start: number,
  pxPerSecond: number,
  dragging: boolean,
): void {
  const prev = useRef({ start, dragging });
  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = { start, dragging };
    const el = ref.current;
    if (!el || before.start === start || before.dragging || dragging) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Noch unterwegs? Von der gerade sichtbaren Stelle weitergleiten statt zu springen.
    const running = el.getAnimations().filter((a) => a.id === SLIDE_ID);
    const offset = running.length > 0 ? new DOMMatrix(getComputedStyle(el).transform).m41 : 0;
    for (const a of running) a.cancel();
    const dx = ((before.start - start) / FLICKS_PER_SECOND) * pxPerSecond + offset;
    if (Math.abs(dx) < 0.5) return;
    el.animate([{ transform: `translateX(${dx}px)` }, { transform: "translateX(0)" }], {
      id: SLIDE_ID,
      duration: SLIDE_MS,
      easing: "cubic-bezier(0.2, 0.7, 0.3, 1)", // = --ease-out
    });
  }, [ref, start, pxPerSecond, dragging]);
}
