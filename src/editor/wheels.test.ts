import { describe, expect, it } from "vitest";
import { WHEEL_STRENGTH, chromaFromPuck, puckFromChroma } from "./wheels";

const luma = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

describe("color wheel mapping", () => {
  it("centre is neutral, the edge reaches the strength, brightness stays", () => {
    expect(chromaFromPuck(0, 0)).toEqual([0, 0, 0]);
    const red = chromaFromPuck(1, 0); // rechts = Rot
    expect(red[0]).toBeCloseTo(WHEEL_STRENGTH, 9);
    expect(red[1]).toBeLessThan(0);
    expect(luma(red)).toBeCloseTo(0, 9);
    const half = chromaFromPuck(0, 0.5);
    expect(Math.max(...half.map(Math.abs))).toBeCloseTo(WHEEL_STRENGTH / 2, 9);
  });

  it("round-trips puck → colour → puck", () => {
    for (const [dx, dy] of [
      [0.6, 0],
      [0, 0.8],
      [-0.5, -0.3],
      [0.2, -0.9],
    ]) {
      const [r, g, b] = chromaFromPuck(dx, dy);
      const [x, y] = puckFromChroma(r, g, b);
      expect(x).toBeCloseTo(dx, 6);
      expect(y).toBeCloseTo(dy, 6);
    }
  });
});
