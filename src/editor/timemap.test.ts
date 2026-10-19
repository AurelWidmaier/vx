import type { Keyframe, TimeMap } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { FLICKS_PER_SECOND as SEC } from "./time";
import { durationFor, localAt, sourceAt, sourceBefore } from "./timemap";

const kf = (t: number, v: number, interp: Keyframe<number>["interp"] = "linear") => ({
  t: Math.round(t * SEC),
  v,
  interp,
});
const s = (f: number) => f / SEC;

// Gleiche Fälle wie `vx_core::timemap::tests` – Bearbeiten und Rendern rechnen gleich.
describe("time map (TS = vx-core)", () => {
  it("constant speed is a straight line", () => {
    const map: TimeMap = { kind: "constant", speed: 2 };
    expect(sourceAt(map, SEC, 3 * SEC)).toBe(7 * SEC);
    expect(localAt(map, SEC, 7 * SEC)).toBe(3 * SEC);
  });

  it("steps add up like the ffmpeg check", () => {
    const map: TimeMap = {
      kind: "curve",
      keyframes: [kf(0, 1, "hold"), kf(1, 2, "hold"), kf(2, 4, "hold")],
    };
    expect(s(durationFor(map, 0, 4 * SEC))).toBeCloseTo(2, 6);
    expect(s(sourceAt(map, 0, 1.25 * SEC))).toBeCloseTo(1.5, 6);
  });

  it("linear ramp matches the closed form and round-trips", () => {
    const map: TimeMap = { kind: "curve", keyframes: [kf(0, 1), kf(2, 3)] };
    expect(s(durationFor(map, 0, 2 * SEC))).toBeCloseTo(Math.log(3), 6);
    for (const t of [0.1, 0.5, 1, 1.09]) {
      expect(s(localAt(map, 0, sourceAt(map, 0, t * SEC)))).toBeCloseTo(t, 6);
    }
  });

  it("is anchored to the content when trimmed; extending left inverts it", () => {
    const map: TimeMap = { kind: "curve", keyframes: [kf(2, 1), kf(4, 1), kf(5, 4)] };
    expect(s(sourceAt(map, 3 * SEC, SEC))).toBeCloseTo(4, 6);
    expect(s(sourceAt(map, 6 * SEC, SEC))).toBeCloseTo(10, 6);
    // 0,5 s Ausgabezeit vor Quelle 4 s (Tempo 1) beginnt bei Quelle 3,5 s
    expect(s(sourceBefore(map, 4 * SEC, 0.5 * SEC))).toBeCloseTo(3.5, 5);
  });
});
