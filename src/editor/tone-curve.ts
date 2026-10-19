import { pchipSlopes } from "./timemap";

/** Ein Punkt einer Tonkurve (x, y), Rec.709-Werte 0..1. */
export type CurvePoint = [number, number];

/** Neutrale Kurve (unverändert). */
export const IDENTITY_CURVE: CurvePoint[] = [
  [0, 0],
  [1, 1],
];

/**
 * Tonkurve zu Punkten – Spiegel von `vx_core::curves::tone_curve` (gleiche Testwerte), nur zum
 * Zeichnen; gerendert wird die in Rust abgetastete Kurve. Monoton kubisch, kein Überschwingen.
 */
export function toneCurve(points: readonly CurvePoint[]): (x: number) => number {
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const pts = points
    .map(([x, y]) => [clamp(x), clamp(y)] as CurvePoint)
    .sort((a, b) => a[0] - b[0])
    .filter((p, i, all) => i === 0 || Math.abs(p[0] - all[i - 1][0]) >= 1e-9);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const ds = pchipSlopes(xs, ys);
  const n = xs.length;
  return (x) => {
    if (n < 2) return x;
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i + 1 < n && xs[i + 1] <= x) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const [t2, t3] = [t * t, t * t * t];
    return clamp(
      (2 * t3 - 3 * t2 + 1) * ys[i] +
        (t3 - 2 * t2 + t) * h * ds[i] +
        (-2 * t3 + 3 * t2) * ys[i + 1] +
        (t3 - t2) * h * ds[i + 1],
    );
  };
}

/** Kurve neutral? (genau die beiden Endpunkte auf der Diagonalen) */
export const isIdentityCurve = (points: readonly CurvePoint[]) =>
  points.length === 2 &&
  points[0][0] === 0 &&
  points[0][1] === 0 &&
  points[1][0] === 1 &&
  points[1][1] === 1;
