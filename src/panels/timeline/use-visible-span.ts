import { useLayoutEffect, useState, type RefObject } from "react";

/** Zusätzlich gezeichneter Rand links/rechts vom Sichtfenster (CSS-px): kein Aufblitzen beim Scrollen. */
const OVERSCAN_PX = 200;

/**
 * Sichtbarer Ausschnitt eines Clips im Timeline-Scrollbereich (CSS-px ab linkem Clip-Rand, mit
 * Rand). Gemeinsam für Tonlinie und Bildstreifen: beide zeichnen nur diesen Ausschnitt.
 */
export function useVisibleSpan(
  anchor: RefObject<HTMLElement | null>,
  width: number,
  clipLeft: number,
): { from: number; to: number } {
  const [visible, setVisible] = useState({ from: 0, to: 0 });

  // Sofort messen (Zoom, Verschieben und Trimmen ändern die Lage des Clips), danach beim Scrollen
  // und bei Größenänderung höchstens einmal pro Bild.
  useLayoutEffect(() => {
    const el = anchor.current;
    const scroller = el?.closest<HTMLElement>(".timeline__scroll");
    if (!el || !scroller) return;
    const measure = () => {
      const span = measureSpan(el, scroller, width);
      setVisible((v) => (v.from === span.from && v.to === span.to ? v : span));
    };
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    measure();
    scroller.addEventListener("scroll", schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", schedule);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [anchor, width, clipLeft]);

  return visible;
}

function measureSpan(
  el: HTMLElement,
  scroller: HTMLElement,
  width: number,
): { from: number; to: number } {
  const clip = el.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  const from = Math.max(0, Math.floor(view.left - clip.left - OVERSCAN_PX));
  const to = Math.max(from, Math.min(width, Math.ceil(view.right - clip.left + OVERSCAN_PX)));
  return { from, to };
}
