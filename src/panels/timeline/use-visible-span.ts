import { useMemo } from "react";
import { useTimelineView } from "./view-store";

/** Zusätzlich gezeichneter Rand links/rechts vom Sichtfenster (CSS-px): kein Aufblitzen beim Scrollen. */
const OVERSCAN_PX = 200;

/**
 * Sichtbarer Ausschnitt eines Clips (CSS-px ab linkem Clip-Rand, mit Rand). Gemeinsam für Tonlinie
 * und Bildstreifen: beide zeichnen nur diesen Ausschnitt. Gerechnet aus der Scrollposition im
 * View-Store (nicht im DOM gemessen) – so stimmt er beim Zoomen schon im selben Bild, und die
 * Komponente zeichnet nur neu, wenn sich der Ausschnitt wirklich ändert.
 */
export function useVisibleSpan(width: number, clipLeft: number): { from: number; to: number } {
  const from = useTimelineView((s) =>
    Math.max(0, Math.floor(s.scrollLeft - clipLeft - OVERSCAN_PX)),
  );
  const to = useTimelineView((s) =>
    Math.min(width, Math.ceil(s.scrollLeft + s.viewWidth - clipLeft + OVERSCAN_PX)),
  );
  return useMemo(() => ({ from, to: Math.max(from, to) }), [from, to]);
}
