import { describe, expect, it } from "vitest";
import { toneCurve } from "./tone-curve";

describe("tone curve (TS = vx-core)", () => {
  it("matches the Rust reference values", () => {
    const s = toneCurve([
      [0, 0.05],
      [0.3, 0.2],
      [0.6, 0.75],
      [1, 0.95],
    ]);
    // aus `vx_core::curves::tests::same_numbers_as_typescript`
    const want = [0.09553571428571428, 0.47417582417582427, 0.8903846153846154];
    [0.15, 0.45, 0.8].forEach((x, i) => expect(s(x)).toBeCloseTo(want[i], 9));
  });

  it("is the identity for the default and holds outside the end points", () => {
    const id = toneCurve([
      [0, 0],
      [1, 1],
    ]);
    expect(id(0.37)).toBeCloseTo(0.37, 12);
    expect(
      toneCurve([
        [0.1, 0.2],
        [1, 1],
      ])(0),
    ).toBe(0.2);
  });
});
