/**
 * Auto-Scroll beim Ziehen an den Rand eines Scrollbereichs (Timeline): je näher am Rand, desto
 * schneller. Läuft pro Bild, solange der Zeiger in der Randzone bleibt – auch ohne Mausbewegung.
 */

/** Breite der Randzone in CSS-px. */
export const EDGE_ZONE_PX = 48;
/** Höchsttempo in CSS-px pro Bild (≈ 1400 px/s bei 60 Hz). */
export const EDGE_MAX_SPEED = 24;

/**
 * Scrolltempo (px pro Bild, negativ = nach links) für Zeigerposition `x` zwischen `left` und
 * `right` der sichtbaren Fläche. Quadratisch: am Zonenanfang sanft, direkt am Rand schnell.
 * Außerhalb der Fläche (Zeiger über den Rand hinaus) volles Tempo.
 */
export function edgeScrollSpeed(x: number, left: number, right: number): number {
  const ramp = (depth: number) => EDGE_MAX_SPEED * Math.min(1, depth / EDGE_ZONE_PX) ** 2;
  if (x < left + EDGE_ZONE_PX) return -ramp(left + EDGE_ZONE_PX - x);
  if (x > right - EDGE_ZONE_PX) return ramp(x - (right - EDGE_ZONE_PX));
  return 0;
}

export interface EdgeAutoScroll {
  /** Mit jeder Zeigerbewegung aufrufen. */
  update(clientX: number, clientY: number): void;
  stop(): void;
}

/**
 * Startet Auto-Scroll für `scroller`. `insetLeft` = links fest stehende Spalte (Spurköpfe), die
 * nicht zur Spurfläche gehört. `onScrolled` läuft nach jedem Scrollschritt (Vorschau nachführen).
 */
export function startEdgeAutoScroll(
  scroller: HTMLElement,
  insetLeft: number,
  onScrolled: () => void,
): EdgeAutoScroll {
  let pointer: { x: number; y: number } | null = null;
  let frame = 0;
  const tick = () => {
    frame = 0;
    if (!pointer) return;
    const rect = scroller.getBoundingClientRect();
    // Nur waagerecht und nur, solange der Zeiger auf Höhe der Timeline ist.
    const inside = pointer.y >= rect.top && pointer.y <= rect.bottom;
    const speed = inside ? edgeScrollSpeed(pointer.x, rect.left + insetLeft, rect.right) : 0;
    if (speed === 0) return;
    const before = scroller.scrollLeft;
    scroller.scrollLeft = before + speed;
    if (scroller.scrollLeft === before) return; // Anfang bzw. Ende erreicht
    onScrolled();
    frame = requestAnimationFrame(tick);
  };
  return {
    update(clientX, clientY) {
      pointer = { x: clientX, y: clientY };
      frame ||= requestAnimationFrame(tick);
    },
    stop() {
      pointer = null;
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
