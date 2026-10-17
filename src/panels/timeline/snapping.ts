import { FLICKS_PER_SECOND } from "../../editor/time";

/** Einrast-Abstand in Bildschirmpixeln (Vorlage: 6–8 px). */
export const SNAP_PX = 8;
/** Volle Sekunden rasten erst ein, wenn eine Sekunde so breit ist – sonst landete alles auf Sekunden. */
export const SECOND_SNAP_MIN_PX = 4 * SNAP_PX;

export interface SnapResult {
  /** Versatz nach dem Einrasten (Flicks). */
  delta: number;
  /** Zeitpunkt, an dem eingerastet wurde (für die Hilfslinie), sonst `null`. */
  at: number | null;
}

/**
 * Verschiebt `delta` so, dass einer der `points` (+ delta) auf ein Ziel einrastet. Vorrang haben
 * echte Ziele (Clip-Kanten, Abspielkopf, Marker); volle Sekunden nur, wenn keins in Reichweite ist.
 */
export function snapDelta(
  delta: number,
  points: number[],
  targets: number[],
  pxPerSecond: number,
): SnapResult {
  const tolerance = (SNAP_PX / pxPerSecond) * FLICKS_PER_SECOND;
  let best: SnapResult = { delta, at: null };
  let bestDist = tolerance;
  for (const p of points) {
    for (const t of targets) {
      const dist = Math.abs(p + delta - t);
      if (dist < bestDist) {
        bestDist = dist;
        best = { delta: t - p, at: t };
      }
    }
  }
  if (best.at !== null || pxPerSecond < SECOND_SNAP_MIN_PX) return best;
  for (const p of points) {
    const t = Math.round((p + delta) / FLICKS_PER_SECOND) * FLICKS_PER_SECOND;
    const dist = Math.abs(p + delta - t);
    if (t >= 0 && dist < bestDist) {
      bestDist = dist;
      best = { delta: t - p, at: t };
    }
  }
  return best;
}
