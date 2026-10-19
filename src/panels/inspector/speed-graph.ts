import type { SpeedPoint } from "@vx/shared-types";
import type { PresetPoint } from "../../editor/speed-presets";
import { MAX_CURVE_SPEED, MIN_CURVE_SPEED, speedFunction } from "../../editor/timemap";

/**
 * Geometrie eines Tempo-Graphen: x 0…1 → `left … left + width`, Tempo logarithmisch um die Mitte
 * (1×), `decade` Pixel je Zehnerpotenz. Kacheln und Editor nutzen dieselbe Abbildung.
 */
export interface CurveFrame {
  left: number;
  width: number;
  /** y von 1× */
  mid: number;
  decade: number;
}

export const xOf = (f: CurveFrame, x: number) => f.left + x * f.width;
export const yOf = (f: CurveFrame, speed: number) =>
  f.mid - Math.log10(Math.min(MAX_CURVE_SPEED, Math.max(MIN_CURVE_SPEED, speed))) * f.decade;
export const speedOfY = (f: CurveFrame, y: number) =>
  Math.min(MAX_CURVE_SPEED, Math.max(MIN_CURVE_SPEED, Math.pow(10, (f.mid - y) / f.decade)));

/** Pfad der (weichen) Kurve – dieselbe Interpolation wie Vorschau und Export. */
export function curvePath(
  points: readonly (PresetPoint | SpeedPoint)[],
  frame: CurveFrame,
  samples: number,
): string {
  const f = speedFunction(points.map((p, i) => ({ id: String(i), mode: "smooth", ...p })));
  let d = "";
  for (let i = 0; i <= samples; i++) {
    const x = i / samples;
    d += `${i === 0 ? "M" : "L"}${xOf(frame, x).toFixed(2)},${yOf(frame, f(x)).toFixed(2)}`;
  }
  return d;
}

/** Hilfslinien bei 3,16× (+½ Dekade) und 0,316× (−½ Dekade). */
export const HALF_DECADE = Math.sqrt(10);
