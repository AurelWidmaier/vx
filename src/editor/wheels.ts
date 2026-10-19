/**
 * Farbräder: Puck-Lage (Kreis, Radius ≤ 1, Bildschirm-Koordinaten mit y nach unten) ↔ ausgewogene
 * Farbverschiebung R, G, B (Helligkeit bleibt gleich). Winkel im Uhrzeigersinn ab rechts = Farbton,
 * passend zum Farbkreis `--wheel-hues` (conic-gradient ab 90°). Am Rand ist der größte Kanal 0,5.
 */

/** Größter Kanalwert am Rand des Rads. */
export const WHEEL_STRENGTH = 0.5;

const LUMA = [0.2126, 0.7152, 0.0722] as const;
const luma = (c: readonly number[]) => c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];

/** Reine Farbe zum Farbton (Grad) – HSV mit voller Sättigung. */
function hueColor(deg: number): [number, number, number] {
  const k = (n: number) => (n + deg / 60) % 6;
  const f = (n: number) => 1 - Math.max(0, Math.min(k(n), 4 - k(n), 1));
  return [f(5), f(3), f(1)];
}

/** Puck (dx, dy) → Verschiebung R, G, B (Summe gewichtet mit Luminanz = 0). */
export function chromaFromPuck(dx: number, dy: number): [number, number, number] {
  const r = Math.min(1, Math.hypot(dx, dy));
  if (r < 1e-6) return [0, 0, 0];
  const deg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
  const c = hueColor(deg);
  const y = luma(c);
  const v = c.map((x) => x - y);
  const max = Math.max(...v.map(Math.abs));
  return v.map((x) => (x / max) * r * WHEEL_STRENGTH) as [number, number, number];
}

/** Verschiebung R, G, B → Puck (dx, dy): Richtung aus dem Farbanteil, Länge aus dem größten Kanal. */
export function puckFromChroma(r: number, g: number, b: number): [number, number] {
  const y = luma([r, g, b]);
  const v = [r - y, g - y, b - y];
  const max = Math.max(...v.map(Math.abs));
  if (max < 1e-6) return [0, 0];
  // Farbton der Richtung: Anteil über dem kleinsten Kanal wie bei HSV
  const lo = Math.min(...v);
  const [R, G, B] = v.map((x) => x - lo);
  const top = Math.max(R, G, B);
  const d = top;
  let h = top === R ? (G - B) / d : top === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h = (((h * 60) % 360) + 360) % 360;
  const radius = Math.min(1, max / WHEEL_STRENGTH);
  const a = (h * Math.PI) / 180;
  return [Math.cos(a) * radius, Math.sin(a) * radius];
}
