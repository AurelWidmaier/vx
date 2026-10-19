import { describe, expect, it } from "vitest";
import {
  insideQuad,
  pointerAngle,
  scaleFactor,
  snapMove,
  snapRotation,
  type Point,
} from "./transform-math";

// 400 × 200 große Ebene, Ecken relativ zur Position (Reihenfolge wie layer_quad)
const box: Point[] = [
  [-200, -100],
  [-200, 100],
  [200, -100],
  [200, 100],
];
const frame = { width: 1920, height: 1080 };

describe("player transform frame", () => {
  it("snaps the centre to the frame centre and edges to the frame borders", () => {
    expect(snapMove([4, -3], box, frame, 6, true)).toEqual({
      pos: [0, 0],
      guides: { x: [0], y: [0] },
    });
    // linke Kante (x - 200) nahe -960 → x = -760
    expect(snapMove([-757, 300], box, frame, 6, true).pos).toEqual([-760, 300]);
    // unten: y + 100 nahe 540 → y = 440
    const r = snapMove([100, 436], box, frame, 6, true);
    expect(r.pos).toEqual([100, 440]);
    expect(r.guides).toEqual({ x: [], y: [540] });
  });

  it("moves freely with Ctrl or outside the tolerance", () => {
    expect(snapMove([4, -3], box, frame, 6, false).pos).toEqual([4, -3]);
    expect(snapMove([50, 70], box, frame, 6, true).pos).toEqual([50, 70]);
  });

  it("scales by the pointer distance to the centre", () => {
    expect(scaleFactor([0, 0], [100, 0], [150, 0])).toBe(1.5);
    expect(scaleFactor([0, 0], [0, 0], [10, 0])).toBe(1);
  });

  it("rotates clockwise, snaps to right angles, Shift = 15° steps, Ctrl = free", () => {
    expect(pointerAngle([0, 0], [0, 10])).toBe(90); // y nach unten = im Uhrzeigersinn
    expect(snapRotation(88, false, false)).toBe(90);
    expect(snapRotation(88, false, true)).toBe(88);
    expect(snapRotation(37, true, false)).toBe(30);
    expect(snapRotation(37.123, false, false)).toBe(37.12);
  });

  it("hit-tests rotated quads", () => {
    expect(insideQuad([0, 0], box)).toBe(true);
    expect(insideQuad([250, 0], box)).toBe(false);
    const diamond: Point[] = [
      [0, -100],
      [-100, 0],
      [100, 0],
      [0, 100],
    ];
    expect(insideQuad([80, 80], diamond)).toBe(false);
    expect(insideQuad([20, 20], diamond)).toBe(true);
  });
});
