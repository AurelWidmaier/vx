import { create } from "zustand";

/** Ansichtszustand der Timeline (kein Projektzustand: kein Undo, nicht gespeichert). */
interface TimelineViewState {
  /** Zoom: Pixel pro Sekunde. */
  pxPerSecond: number;
  setZoom(pxPerSecond: number): void;
}

export const MIN_ZOOM = 2;
export const MAX_ZOOM = 800;

export const useTimelineView = create<TimelineViewState>()((set) => ({
  pxPerSecond: 40,
  setZoom: (z) => set({ pxPerSecond: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) }),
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
