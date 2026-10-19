/**
 * Rechenlogik des Transform-Rahmens im Player (rein, getestet). Alle Koordinaten in Sequenz-Pixeln,
 * Ursprung Bildmitte, y nach unten – wie `geometry::layer_quad`.
 */

export type Point = [number, number];

/** Hilfslinien, an denen eingerastet wurde (Sequenz-Pixel; x = senkrechte, y = waagerechte Linie). */
export interface Guides {
  x: number[];
  y: number[];
}

/**
 * Verschieben mit Einrasten: Mitte der Ebene auf die Bildmitte, ihre Kanten auf die Bildränder.
 * `corners` relativ zur Position, `tolerance` in Sequenz-Pixeln. `snap = false` (Strg) = frei.
 */
export function snapMove(
  pos: Point,
  corners: readonly Point[],
  frame: { width: number; height: number },
  tolerance: number,
  snap: boolean,
): { pos: Point; guides: Guides } {
  const guides: Guides = { x: [], y: [] };
  if (!snap) return { pos, guides };
  const axis = (value: number, lo: number, hi: number, half: number, out: number[]) => {
    // Kandidaten: (Ebenen-Bezug, Ziellinie). Der nächste innerhalb der Toleranz gewinnt.
    const options: [number, number][] = [
      [(lo + hi) / 2, 0],
      [lo, -half],
      [hi, half],
    ];
    let best: { delta: number; line: number } | null = null;
    for (const [offset, line] of options) {
      const delta = line - (value + offset);
      if (Math.abs(delta) <= tolerance && (!best || Math.abs(delta) < Math.abs(best.delta))) {
        best = { delta, line };
      }
    }
    if (!best) return value;
    out.push(best.line);
    return value + best.delta;
  };
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return {
    pos: [
      axis(pos[0], Math.min(...xs), Math.max(...xs), frame.width / 2, guides.x),
      axis(pos[1], Math.min(...ys), Math.max(...ys), frame.height / 2, guides.y),
    ],
    guides,
  };
}

/** Skalierfaktor aus dem Abstand des Zeigers zur Ebenenmitte (Start → jetzt). */
export function scaleFactor(center: Point, start: Point, now: Point): number {
  const d0 = Math.hypot(start[0] - center[0], start[1] - center[1]);
  const d1 = Math.hypot(now[0] - center[0], now[1] - center[1]);
  return d0 > 0 ? d1 / d0 : 1;
}

/** Winkel (Grad, im Uhrzeigersinn bei y nach unten) des Zeigers um die Mitte. */
export function pointerAngle(center: Point, p: Point): number {
  return (Math.atan2(p[1] - center[1], p[0] - center[0]) * 180) / Math.PI;
}

/**
 * Drehen mit Einrasten: Umschalt = 15°-Schritte; sonst rastet es auf Vielfache von 90° ein, wenn
 * es näher als `tolerance` Grad ist; Strg = frei. Ergebnis auf 0,01° gerundet.
 */
export function snapRotation(angle: number, shift: boolean, free: boolean, tolerance = 3): number {
  let a = angle;
  if (shift) a = Math.round(a / 15) * 15;
  else if (!free) {
    const right = Math.round(a / 90) * 90;
    if (Math.abs(a - right) <= tolerance) a = right;
  }
  return Math.round(a * 100) / 100;
}

/** Liegt `p` im (konvexen) Viereck? Ecken in der Reihenfolge von `layer_quad`. */
export function insideQuad(p: Point, corners: readonly Point[]): boolean {
  const [tl, bl, tr, br] = corners;
  const ring = [tl, tr, br, bl];
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % 4]];
    const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (cross === 0) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

/** Punkt in die ungedrehte Ebene umrechnen (relativ zur Position, Drehung im Uhrzeigersinn). */
export function toLocal(p: Point, position: Point, rotationDeg: number): Point {
  const a = (rotationDeg * Math.PI) / 180;
  const [x, y] = [p[0] - position[0], p[1] - position[1]];
  const [sin, cos] = [Math.sin(a), Math.cos(a)];
  return [x * cos + y * sin, -x * sin + y * cos];
}

export type CropEdge = "left" | "top" | "right" | "bottom";

/** Mindestens so viel bleibt vom Bild stehen (Anteil), höchstens so viel lässt sich je Seite kappen. */
const MIN_KEEP = 0.01;
const MAX_CROP = 0.9;

/**
 * Zuschnitt aus der Zeigerposition: `local` in der ungedrehten Ebene, `half` = halbe Breite/Höhe
 * der ungeschnittenen Ebene. Der Zuschnitt gilt für das angezeigte (gespiegelte) Bild – passend zur
 * Geometrie. Ergebnis [links, oben, rechts, unten], begrenzt (je Seite ≤ 90 %, Rest ≥ 1 %).
 */
export function cropFromPointer(
  edges: readonly CropEdge[],
  local: Point,
  half: Point,
  crop: readonly [number, number, number, number],
): [number, number, number, number] {
  const u = (local[0] + half[0]) / (2 * half[0]);
  const v = (local[1] + half[1]) / (2 * half[1]);
  let [l, t, r, b] = crop;
  const fit = (x: number, other: number) =>
    Math.min(MAX_CROP, Math.max(0, Math.min(x, 1 - other - MIN_KEEP)));
  const round = (x: number) => Math.round(x * 1000) / 1000;
  if (edges.includes("left")) l = fit(u, r);
  if (edges.includes("right")) r = fit(1 - u, l);
  if (edges.includes("top")) t = fit(v, b);
  if (edges.includes("bottom")) b = fit(1 - v, t);
  return [round(l), round(t), round(r), round(b)];
}
