import type { CurveMode, SpeedPoint } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import {
  MIN_POINT_GAP,
  addPoint,
  canRemovePoint,
  movePoint,
  removePoint,
  setPointMode,
  snapToGrid,
} from "./speed-curve";
import { speedFunction } from "./timemap";

const pt = (id: string, x: number, speed: number, mode: CurveMode = "smooth"): SpeedPoint => ({
  id,
  x,
  speed,
  mode,
});
const base = [pt("a", 0, 1), pt("b", 0.5, 4), pt("c", 1, 1)];

describe("speed curve point operations", () => {
  it("adds a point exactly on the curve, keeping the segment mode", () => {
    const next = addPoint(base, 0.25, "n");
    expect(next?.map((p) => p.id)).toEqual(["a", "n", "b", "c"]);
    expect(next?.[1].speed).toBeCloseTo(speedFunction(base)(0.25), 12);
    const linear = [pt("a", 0, 1, "linear"), pt("c", 1, 10)];
    expect(addPoint(linear, 0.5, "n")?.[1].mode).toBe("linear");
    // zu nah an einem Punkt oder am Rand → nichts
    expect(addPoint(base, 0.5 + MIN_POINT_GAP / 2, "n")).toBeNull();
    expect(addPoint(base, 0, "n")).toBeNull();
    expect(addPoint(base, 1, "n")).toBeNull();
  });

  it("moves between the neighbours; end points only vertically; speed clamped", () => {
    const moved = movePoint(base, "b", 2, 50);
    expect(moved[1]).toMatchObject({ x: 1 - MIN_POINT_GAP, speed: 10 });
    expect(movePoint(base, "b", -1, 0.01)[1]).toMatchObject({ x: MIN_POINT_GAP, speed: 0.1 });
    expect(movePoint(base, "a", 0.3, 2)[0]).toMatchObject({ x: 0, speed: 2 });
    expect(movePoint(base, "c", 0.3, 2)[2]).toMatchObject({ x: 1, speed: 2 });
  });

  it("removes inner points only", () => {
    expect(canRemovePoint(base, "a")).toBe(false);
    expect(canRemovePoint(base, "b")).toBe(true);
    expect(removePoint(base, "b").map((p) => p.id)).toEqual(["a", "c"]);
    expect(removePoint(base, "c").map((p) => p.id)).toEqual(["a", "b", "c"]);
  });

  it("sets the transition mode and snaps to grid speeds", () => {
    expect(setPointMode(base, "b", "hold")[1].mode).toBe("hold");
    expect(snapToGrid(2.4)).toBe(2);
    expect(snapToGrid(2.6)).toBe(3);
    expect(snapToGrid(0.18)).toBe(0.25);
    expect(snapToGrid(40)).toBe(10);
  });
});
