import type { MaskShape } from "../../editor/commands/masks";
import type { Point } from "./transform-math";

/**
 * Masken im Player. Masken leben im Inhalt der Ebene (`effects/core.mask/mask.wgsl`): Anteile von
 * Breite/Höhe in Anzeigerichtung, vor Spiegeln und Zuschnitt. Hier rechnen wir in
 * „Inhaltseinheiten“: x ∈ [0, aspect], y ∈ [0, 1] (y nach unten) – darin sind Kreise rund und
 * Drehungen winkeltreu. `ContentFrame` bildet sie auf Sequenz-Pixel ab (inkl. Größe, Drehung und
 * Spiegeln der Ebene), daher folgt der Rahmen genau dem gezeichneten Bild.
 */
export interface ContentFrame {
  origin: Point;
  /** Sequenz-Pixel je Inhaltseinheit in x bzw. y. */
  ex: Point;
  ey: Point;
  aspect: number;
}

const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const mul = (a: Point, k: number): Point => [a[0] * k, a[1] * k];

/**
 * Rahmen aus den ungeschnittenen Ecken der Ebene (`LayerGeometry.fullCorners`: oben links, unten
 * links, oben rechts, unten rechts, relativ zur Position). Spiegeln kehrt die Achsen um – die
 * Maske ist am Inhalt und wird mitgespiegelt.
 */
export function contentFrame(
  full: Point[],
  position: Point,
  flip: [boolean, boolean],
  aspect: number,
): ContentFrame {
  const [tl, bl, tr] = full.map((c) => add(c, position));
  let origin = tl;
  let ex = mul(sub(tr, tl), 1 / aspect);
  let ey = sub(bl, tl);
  if (flip[0]) {
    origin = add(origin, mul(ex, aspect));
    ex = mul(ex, -1);
  }
  if (flip[1]) {
    origin = add(origin, ey);
    ey = mul(ey, -1);
  }
  return { origin, ex, ey, aspect };
}

export function toSequence(f: ContentFrame, c: Point): Point {
  return add(f.origin, add(mul(f.ex, c[0]), mul(f.ey, c[1])));
}

export function fromSequence(f: ContentFrame, p: Point): Point {
  const d = sub(p, f.origin);
  const det = f.ex[0] * f.ey[1] - f.ex[1] * f.ey[0];
  if (Math.abs(det) < 1e-12) return [0, 0];
  return [(d[0] * f.ey[1] - d[1] * f.ey[0]) / det, (f.ex[0] * d[1] - f.ex[1] * d[0]) / det];
}

/** Werte einer Maske (wie im Manifest `core.mask`). */
export interface MaskValues {
  shape: MaskShape;
  position: Point;
  rotation: number;
  size: Point;
  feather: number;
  roundness: number;
}

export function maskCenter(m: MaskValues, aspect: number): Point {
  return [(0.5 + m.position[0]) * aspect, 0.5 + m.position[1]];
}

/** Halbe Breite/Höhe in Inhaltseinheiten. */
export function maskHalf(m: MaskValues, aspect: number): Point {
  return [(m.size[0] * aspect) / 2, m.size[1] / 2];
}

/** Drehung im Uhrzeigersinn (y nach unten). */
export function rotate(v: Point, deg: number): Point {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [c * v[0] - s * v[1], s * v[0] + c * v[1]];
}

/** Punkt im eigenen Koordinatensystem der Maske (Mitte = 0, ungedreht). */
export function toMaskLocal(m: MaskValues, aspect: number, c: Point): Point {
  return rotate(sub(c, maskCenter(m, aspect)), -m.rotation);
}

export function fromMaskLocal(m: MaskValues, aspect: number, q: Point): Point {
  return add(maskCenter(m, aspect), rotate(q, m.rotation));
}

/** Weiche Kante in Inhaltseinheiten (Shader: feather × halbe kürzere Seite). */
export function featherUnits(m: MaskValues, aspect: number): number {
  return m.feather * 0.5 * Math.min(aspect, 1);
}

/** Linien weit über die Ebene hinaus (Teilen/Filmstreifen); der Player schneidet sie am Bild ab. */
const LONG = 4;

/**
 * Umriss der Maske als Linienzüge in Inhaltseinheiten; `closed` = geschlossene Form. Teilen ist
 * eine Linie, der Filmstreifen zwei.
 */
export function maskOutline(m: MaskValues, aspect: number): { points: Point[]; closed: boolean }[] {
  const [hw, hh] = maskHalf(m, aspect);
  const at = (q: Point) => fromMaskLocal(m, aspect, q);
  const line = (y: number) => ({ points: [at([-LONG, y]), at([LONG, y])], closed: false });
  switch (m.shape) {
    case "split":
      return [line(0)];
    case "filmstrip":
      return [line(-hh), line(hh)];
    case "circle": {
      const points: Point[] = [];
      for (let i = 0; i < 64; i++) {
        const a = (i / 64) * 2 * Math.PI;
        points.push(at([Math.cos(a) * hw, Math.sin(a) * hh]));
      }
      return [{ points, closed: true }];
    }
    case "rect": {
      const r = Math.min(Math.max(m.roundness, 0), 1) * Math.min(hw, hh);
      const points: Point[] = [];
      const corners: [number, number, number][] = [
        [hw - r, -hh + r, -90],
        [hw - r, hh - r, 0],
        [-hw + r, hh - r, 90],
        [-hw + r, -hh + r, 180],
      ];
      for (const [cx, cy, start] of corners) {
        const steps = r > 0 ? 8 : 0;
        for (let i = 0; i <= steps; i++) {
          const a = ((start + (i / Math.max(steps, 1)) * 90) * Math.PI) / 180;
          points.push(at([cx + Math.cos(a) * r, cy + Math.sin(a) * r]));
        }
      }
      return [{ points, closed: true }];
    }
  }
}

/** Neue Position nach Verschieben um `delta` (Inhaltseinheiten). */
export function movedPosition(start: Point, delta: Point, aspect: number): Point {
  return [start[0] + delta[0] / aspect, start[1] + delta[1]];
}

/**
 * Neue Größe, wenn ein Griff an `c` (Inhaltseinheiten) gezogen wird: der Abstand zur Mitte in der
 * gedrehten Maske ist die halbe Breite bzw. Höhe; `axes` legt fest, welche sich ändern.
 */
export function resizedSize(
  m: MaskValues,
  aspect: number,
  c: Point,
  axes: { w: boolean; h: boolean },
): Point {
  const q = toMaskLocal(m, aspect, c);
  const clamp = (v: number) => Math.min(4, Math.max(0.005, v));
  return [
    axes.w ? clamp((2 * Math.abs(q[0])) / aspect) : m.size[0],
    axes.h ? clamp(2 * Math.abs(q[1])) : m.size[1],
  ];
}

/** Winkel des Zeigers um die Maskenmitte in Grad (im Uhrzeigersinn, 0 = rechts). */
export function pointerAngle(m: MaskValues, aspect: number, c: Point): number {
  const d = sub(c, maskCenter(m, aspect));
  return (Math.atan2(d[1], d[0]) * 180) / Math.PI;
}
