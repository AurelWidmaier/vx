import type { CurveMode, SpeedPoint } from "@vx/shared-types";
import { MAX_CURVE_SPEED, MIN_CURVE_SPEED, speedFunction } from "./timemap";

/**
 * Punkt-Operationen des Kurven-Editors (rein, ohne Store): hinzufügen, verschieben, entfernen,
 * Übergang setzen. Ergebnis immer gültig im Sinn von `vx_core::validate` (≥ 2 Punkte, sortiert,
 * erster bei x = 0, letzter bei x = 1, Tempo im Bereich).
 */

/** Mindestabstand zweier Punkte (Anteil der Quellstrecke). */
export const MIN_POINT_GAP = 0.005;

/** Raster-Tempi beim Ziehen mit Strg. */
export const SPEED_GRID = [0.1, 0.25, 0.5, 1, 2, 3, 5, 10] as const;

const clampSpeed = (v: number) => Math.min(MAX_CURVE_SPEED, Math.max(MIN_CURVE_SPEED, v));

/** Neuer Punkt bei x genau auf der Kurve; `null`, wenn x zu nah an einem vorhandenen Punkt liegt. */
export function addPoint(
  points: readonly SpeedPoint[],
  x: number,
  id: string,
): SpeedPoint[] | null {
  if (!(x > 0 && x < 1)) return null;
  if (points.some((p) => Math.abs(p.x - x) < MIN_POINT_GAP)) return null;
  const speed = speedFunction(points)(x);
  // Der neue Punkt übernimmt den Übergang des Abschnitts, in den er fällt: Form bleibt erhalten.
  const mode = [...points].reverse().find((p) => p.x < x)?.mode ?? "smooth";
  return [...points, { id, x, speed, mode }].sort((a, b) => a.x - b.x);
}

/** Erlaubter x-Bereich eines Punkts (Endpunkte sind fest). */
export function xRange(points: readonly SpeedPoint[], id: string): [number, number] {
  const i = points.findIndex((p) => p.id === id);
  if (i <= 0) return [0, 0];
  if (i === points.length - 1) return [1, 1];
  return [points[i - 1].x + MIN_POINT_GAP, points[i + 1].x - MIN_POINT_GAP];
}

/** Punkt verschieben: x zwischen den Nachbarn (Endpunkte nur senkrecht), Tempo im Bereich. */
export function movePoint(
  points: readonly SpeedPoint[],
  id: string,
  x: number,
  speed: number,
): SpeedPoint[] {
  const [lo, hi] = xRange(points, id);
  return points.map((p) =>
    p.id === id ? { ...p, x: Math.min(hi, Math.max(lo, x)), speed: clampSpeed(speed) } : p,
  );
}

/** Entfernbar: kein Endpunkt (die Kurve braucht immer Anfang und Ende). */
export const canRemovePoint = (points: readonly SpeedPoint[], id: string): boolean => {
  const i = points.findIndex((p) => p.id === id);
  return i > 0 && i < points.length - 1;
};

export function removePoint(points: readonly SpeedPoint[], id: string): SpeedPoint[] {
  return canRemovePoint(points, id) ? points.filter((p) => p.id !== id) : [...points];
}

export function setPointMode(
  points: readonly SpeedPoint[],
  id: string,
  mode: CurveMode,
): SpeedPoint[] {
  return points.map((p) => (p.id === id ? { ...p, mode } : p));
}

/** Nächstes Raster-Tempo (logarithmisch nächstgelegen). */
export function snapToGrid(speed: number): number {
  let best: number = SPEED_GRID[0];
  for (const v of SPEED_GRID) {
    if (Math.abs(Math.log10(v / speed)) < Math.abs(Math.log10(best / speed))) best = v;
  }
  return best;
}
