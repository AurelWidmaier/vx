import { create } from "zustand";

/** Ansichtszustand der Timeline (kein Projektzustand: kein Undo, nicht gespeichert). */
interface TimelineViewState {
  /** Zoom: Pixel pro Sekunde. */
  pxPerSecond: number;
  /**
   * Sichtbarer Bereich: Scrollposition (= Spurflächen-px am linken Rand) und Breite des
   * Scrollbereichs. Steht im Store statt im DOM gemessen zu werden: Zoom und Scrollposition ändern
   * sich so in EINEM Schritt, und Tonlinie, Bildstreifen und Lineal zeichnen nur einmal pro Bild.
   */
  scrollLeft: number;
  viewWidth: number;
  /** Zoom setzen; mit `scrollLeft` (Zoom-Anker) im selben Schritt auch die Scrollposition. */
  setZoom(pxPerSecond: number, scrollLeft?: number): void;
  setScroll(scrollLeft: number, viewWidth: number): void;
  /**
   * Zoom-Aktionen der sichtbaren Timeline (sie kennt Scrollbereich und Abspielkopf), für Tasten.
   * Ab M2 rufen Befehle der Command-Registry sie auf.
   */
  controls: { zoomBy(factor: number): void; fit(): void } | null;
  /** Skimming: Zeit unter der Maus (Flicks) oder `null`. Nur Anzeige (Linie + Player). */
  skimAt: number | null;
  /**
   * Teilen-Werkzeug: Schnittstelle unter der Maus (gerastet) und der Clip darunter. Gestrichelte
   * Linie im Clip und Skimming-Linie nutzen dieselbe Zeit, damit beide genau übereinander liegen.
   */
  bladeHover: { clipId: string; at: number } | null;
}

export const MIN_ZOOM = 2;
export const MAX_ZOOM = 800;

export const useTimelineView = create<TimelineViewState>()((set) => ({
  pxPerSecond: 40,
  scrollLeft: 0,
  viewWidth: 4000,
  setZoom: (z, scrollLeft) =>
    set((s) => ({
      pxPerSecond: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)),
      scrollLeft: scrollLeft === undefined ? s.scrollLeft : Math.max(0, scrollLeft),
    })),
  setScroll: (scrollLeft, viewWidth) =>
    set((s) =>
      s.scrollLeft === scrollLeft && s.viewWidth === viewWidth ? s : { scrollLeft, viewWidth },
    ),
  controls: null,
  skimAt: null,
  bladeHover: null,
}));

/** Lineal-Abstände in Sekunden; gewählt wird der kleinste mit genug Platz für die Beschriftung. */
const STEPS = [1 / 30, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];

export function rulerStep(pxPerSecond: number, minPx = 70): number {
  return STEPS.find((s) => s * pxPerSecond >= minPx) ?? STEPS[STEPS.length - 1];
}

/**
 * Lineal-Beschriftung wie in Profi-Programmen: „00:05“, ab einer Stunde „1:02:05“; liegt eine Marke
 * zwischen zwei Sekunden (starker Zoom), zeigt sie die Bildnummer der Sekunde („15f“).
 */
export function formatRulerLabel(seconds: number, step: number, fps = 30): string {
  const whole = Math.floor(seconds + 1e-9);
  const frame = Math.round((seconds - whole) * fps);
  if (step < 1 && frame > 0 && frame < fps) return `${frame}f`;
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const sec = String(whole % 60).padStart(2, "0");
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${sec}`
    : `${String(m).padStart(2, "0")}:${sec}`;
}

/** Zwischenticks je Beschriftungsabstand: so viele, dass sie mindestens ~10 px auseinanderliegen. */
export function minorTicks(stepPx: number): number {
  if (stepPx >= 100) return 10;
  if (stepPx >= 50) return 5;
  if (stepPx >= 20) return 2;
  return 1;
}

/**
 * Zoom so, dass der Inhalt `share` der sichtbaren Breite belegt (Vorlage: ≈ 35 % beim Öffnen,
 * „an Fenster anpassen“ ≈ 90 %).
 */
export function zoomToFit(durationSec: number, viewportPx: number, share: number): number {
  if (durationSec <= 0 || viewportPx <= 0) return 40;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (viewportPx * share) / durationSec));
}

/** Dauer der Zoom-Glättung (Vorlage: 80–120 ms). */
export const ZOOM_ANIMATION_MS = 100;

/** Rad-Ausschlag → Zoomfaktor: eine Mausrad-Raste (deltaY ≈ 100) ≈ ×1,2, Trackpads entsprechend feiner. */
export function wheelZoomFactor(deltaY: number): number {
  return Math.exp(Math.max(-300, Math.min(300, -deltaY)) * 0.0018);
}

/**
 * Zwischenwert der Zoom-Glättung bei Fortschritt `t` (0..1): logarithmisch (gleich schnell beim
 * Ein- und Auszoomen) mit ease-out (reagiert sofort, kommt weich an).
 */
export function zoomAt(from: number, to: number, t: number): number {
  const k = 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
  return from * (to / from) ** k;
}

/**
 * Seitenwechsel beim Abspielen: liegt der Kopf (x, Inhalts-px) außerhalb der sichtbaren Spurfläche,
 * neue Scrollposition mit dem Kopf am linken Rand (+ `margin`); sonst `null` (nichts tun).
 */
export function pageForPlayhead(
  x: number,
  scrollLeft: number,
  laneWidth: number,
  margin: number,
): number | null {
  if (x >= scrollLeft && x <= scrollLeft + laneWidth - margin) return null;
  return Math.max(0, x - margin);
}
