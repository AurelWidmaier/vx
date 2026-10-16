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

/** Lineal-Beschriftung: „0:05“, „1:02:03“, bei Sekundenbruchteilen „0:01.5“. */
export function formatRulerLabel(seconds: number, step: number): string {
  const whole = Math.floor(seconds + 1e-9);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, "0");
  const base = h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
  if (step >= 1) return base;
  const frac = Math.round((seconds - whole) * 10);
  return frac === 0 ? base : `${base}.${frac}`;
}
