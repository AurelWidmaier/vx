import { describe, expect, it } from "vitest";
import { DEFAULT_PEN_PATH } from "../../editor/commands/masks";
import {
  contentFrame,
  deleteNode,
  insertNode,
  moveAnchor,
  moveHandle,
  nearestOnPath,
  penNodes,
  penPoints,
  penSvgPath,
  toggleSmooth,
  fromSequence,
  maskCenter,
  maskOutline,
  movedPosition,
  pointerAngle,
  resizedSize,
  toSequence,
  type MaskValues,
} from "./mask-math";
import type { Point } from "./transform-math";

// 16:9-Ebene, 1920 × 1080 Sequenz-Pixel, mittig (Ecken relativ zur Position)
const FULL: Point[] = [
  [-960, -540],
  [-960, 540],
  [960, -540],
  [960, 540],
];
const ASPECT = 16 / 9;

const mask = (over: Partial<MaskValues> = {}): MaskValues => ({
  shape: "rect",
  position: [0, 0],
  rotation: 0,
  size: [0.5, 0.5],
  feather: 0,
  roundness: 0,
  ...over,
});

const close = (a: Point, b: Point) => {
  expect(a[0]).toBeCloseTo(b[0], 6);
  expect(a[1]).toBeCloseTo(b[1], 6);
};

describe("mask math", () => {
  it("maps content units to sequence pixels and back", () => {
    const f = contentFrame(FULL, [100, 50], [false, false], ASPECT);
    close(toSequence(f, [0, 0]), [-860, -490]);
    close(toSequence(f, [ASPECT, 1]), [1060, 590]);
    close(fromSequence(f, toSequence(f, [0.3, 0.7])), [0.3, 0.7]);
  });

  it("mirrors with the layer", () => {
    const f = contentFrame(FULL, [0, 0], [true, false], ASPECT);
    // Inhalt links oben liegt nach dem Spiegeln rechts oben
    close(toSequence(f, [0, 0]), [960, -540]);
    close(fromSequence(f, [-960, 540]), [ASPECT, 1]);
  });

  it("places the outline where the shader cuts", () => {
    const f = contentFrame(FULL, [0, 0], [false, false], ASPECT);
    const m = mask({ position: [0.25, 0] });
    // Mitte bei 75 % der Breite → x = 480 px
    close(toSequence(f, maskCenter(m, ASPECT)), [480, 0]);
    const [rect] = maskOutline(m, ASPECT);
    const xs = rect.points.map((p) => toSequence(f, p)[0]);
    expect(Math.min(...xs)).toBeCloseTo(0);
    expect(Math.max(...xs)).toBeCloseTo(960);
    expect(maskOutline(mask({ shape: "filmstrip" }), ASPECT)).toHaveLength(2);
  });

  it("moves, resizes and rotates in content units", () => {
    const m = mask({ rotation: 90 });
    expect(movedPosition([0, 0], [ASPECT * 0.1, 0.2], ASPECT)).toEqual([0.1, 0.2]);
    // 90° gedreht: ein Griff 0,3 unter der Mitte verändert die BREITE
    const c = maskCenter(m, ASPECT);
    const size = resizedSize(m, ASPECT, [c[0], c[1] + 0.3], { w: true, h: false });
    expect(size[0]).toBeCloseTo(0.6 / ASPECT);
    expect(size[1]).toBe(0.5);
    expect(pointerAngle(m, ASPECT, [c[0], c[1] + 1])).toBeCloseTo(90);
  });
});

describe("pen path", () => {
  const square = penNodes(DEFAULT_PEN_PATH);

  it("reads and writes the node format", () => {
    expect(square).toHaveLength(4);
    expect(penPoints(square)).toEqual(DEFAULT_PEN_PATH);
  });

  it("inserts a node without changing the shape", () => {
    const smooth = toggleSmooth(square, 1);
    const { segment, t } = nearestOnPath(smooth, [1, 0]);
    expect(segment).toBe(1);
    const more = insertNode(smooth, segment, t);
    expect(more).toHaveLength(5);
    // neuer Knoten liegt auf der alten Kurve: dort wieder die nächste Stelle, Abstand 0
    const again = nearestOnPath(more, more[2].a);
    expect([
      [1, 1],
      [2, 0],
    ]).toContainEqual([again.segment, again.t]);
    // Die halbe Kurve davor endet im neuen Knoten, die Griffe sind kürzer geworden
    expect(more[1].out[0]).toBeLessThan(smooth[1].out[0]);
    expect(more[2].a[0]).toBeGreaterThan(0.9);
  });

  it("inserts corners on straight edges", () => {
    const more = insertNode(square, 1, 0.5);
    expect(more[2]).toEqual({ a: [1, 0], in: [1, 0], out: [1, 0] });
    expect(more[1]).toEqual(square[1]);
  });

  it("toggles corners, moves anchors and mirrors handles", () => {
    const smooth = toggleSmooth(square, 0);
    expect(smooth[0].in).not.toEqual(smooth[0].a);
    expect(toggleSmooth(smooth, 0)[0]).toEqual({ a: [-1, -1], in: [-1, -1], out: [-1, -1] });
    const moved = moveAnchor(smooth, 0, [-0.5, -0.5]);
    expect(moved[0].a).toEqual([-0.5, -0.5]);
    close(
      [moved[0].out[0] - moved[0].a[0], moved[0].out[1] - moved[0].a[1]],
      [smooth[0].out[0] - smooth[0].a[0], smooth[0].out[1] - smooth[0].a[1]],
    );
    const pulled = moveHandle(smooth, 0, "out", [0, -1], true);
    expect(pulled[0].in).toEqual([-2, -1]);
    expect(moveHandle(smooth, 0, "out", [0, -1], false)[0].in).toEqual(smooth[0].in);
    expect(deleteNode(square, 0)).toHaveLength(3);
    expect(deleteNode(deleteNode(square, 0), 0)).toHaveLength(3);
  });

  it("builds a closed svg path", () => {
    const d = penSvgPath(square, (p) => p);
    expect(d.startsWith("M -1.00 -1.00 C")).toBe(true);
    expect(d.endsWith("Z")).toBe(true);
  });
});
