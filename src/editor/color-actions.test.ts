import type { Clip } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { CURVE_MIN_GAP, addCurvePoint, curvePoints } from "./color-actions";
import { IDENTITY_CURVE, toneCurve, type CurvePoint } from "./tone-curve";

describe("curve editing", () => {
  it("adds a point exactly on the curve and keeps the order", () => {
    const s: CurvePoint[] = [
      [0, 0],
      [0.5, 0.7],
      [1, 1],
    ];
    const next = addCurvePoint(s, 0.25);
    expect(next?.map((p) => p[0])).toEqual([0, 0.25, 0.5, 1]);
    expect(next?.[1][1]).toBeCloseTo(toneCurve(s)(0.25), 12);
    expect(addCurvePoint(s, 0.5 + CURVE_MIN_GAP / 2)).toBeNull();
  });

  it("reads the curve of a clip, identity when the effect is missing", () => {
    const clip = { effects: [] } as unknown as Clip;
    expect(curvePoints(clip, "red")).toEqual(IDENTITY_CURVE);
    const withCurve = {
      effects: [
        {
          effectId: "core.curves",
          params: {
            red: {
              value: [
                [0, 0.1],
                [1, 0.9],
              ],
            },
          },
        },
      ],
    } as unknown as Clip;
    expect(curvePoints(withCurve, "red")).toEqual([
      [0, 0.1],
      [1, 0.9],
    ]);
  });
});
