import type { CurveMode, SpeedPoint, TimeMap } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { FLICKS_PER_SECOND as SEC } from "./time";
import { durationFor, localAt, sourceAt, sourceSpan, speedFunction, splitCurve } from "./timemap";

const pt = (x: number, speed: number, mode: CurveMode = "smooth"): SpeedPoint => ({
  id: `p${x}`,
  x,
  speed,
  mode,
});
const curve = (points: SpeedPoint[]): TimeMap => ({ kind: "curve", points, frameBlend: "none" });
const s = (f: number) => f / SEC;

// Gleiche Fälle wie `vx_core::timemap::tests` – Bearbeiten und Rendern rechnen gleich.
describe("time map (TS = vx-core)", () => {
  it("constant speed halves and doubles the duration", () => {
    expect(durationFor({ kind: "constant", speed: 2 }, 4 * SEC)).toBe(2 * SEC);
    expect(s(durationFor(curve([pt(0, 0.5), pt(1, 0.5)]), 4 * SEC))).toBeCloseTo(8, 6);
    expect(s(durationFor(curve([pt(0, 2), pt(1, 2)]), 4 * SEC))).toBeCloseTo(2, 6);
  });

  it("PCHIP stays within the points and the range", () => {
    const f = speedFunction([pt(0, 1), pt(0.3, 8), pt(0.5, 0.2), pt(0.7, 8), pt(1, 1)]);
    for (let i = 0; i <= 1000; i++) {
      const v = f(i / 1000);
      expect(v).toBeGreaterThanOrEqual(0.2 - 1e-9);
      expect(v).toBeLessThanOrEqual(8 + 1e-9);
    }
    const g = speedFunction([pt(0, 50), pt(1, 0.001)]);
    expect([g(0), g(1)]).toEqual([10, 0.1]);
  });

  it("output and source round trip", () => {
    const map = curve([pt(0, 1), pt(0.44, 4.1), pt(0.69, 0.25), pt(1, 1)]);
    const duration = 5 * SEC;
    for (let i = 1; i < 50; i++) {
      const local = Math.round((duration * i) / 50);
      const src = sourceAt(map, 2 * SEC, duration, local);
      expect(s(localAt(map, 2 * SEC, duration, src))).toBeCloseTo(s(local), 6);
    }
  });

  it("hold and linear modes", () => {
    expect(speedFunction([pt(0, 1, "hold"), pt(0.5, 4), pt(1, 4)])(0.49)).toBeCloseTo(1, 12);
    expect(speedFunction([pt(0, 1, "linear"), pt(1, 100)])(0.5)).toBeCloseTo(Math.sqrt(10), 9);
  });

  it("matches the Rust value of a known curve", () => {
    // Referenz aus vx-core (siehe `same_numbers_as_typescript`): Welle über 5 s Quelle
    const map = curve([pt(0, 1), pt(0.44, 4.1), pt(0.69, 0.25), pt(1, 1)]);
    expect(sourceSpan(map, durationFor(map, 5 * SEC))).toBeCloseTo(5 * SEC, -1);
    expect(s(durationFor(map, 5 * SEC))).toBeCloseTo(RUST_WAVE_DURATION, 6);
  });

  it("splitting keeps both halves continuous", () => {
    const pts = [pt(0, 1), pt(0.5, 4), pt(1, 1)];
    let n = 0;
    const [l, r] = splitCurve(pts, 0.25, () => `n${n++}`);
    expect(l.map((p) => p.x)).toEqual([0, 1]);
    expect(r.map((p) => p.x)).toEqual([0, (0.5 - 0.25) / 0.75, 1]);
    expect(l[1].speed).toBeCloseTo(r[0].speed, 12);
    expect(l[1].speed).toBeCloseTo(speedFunction(pts)(0.25), 12);
  });
});

/** Von `vx_core::timemap::tests::same_numbers_as_typescript` ausgegeben. */
const RUST_WAVE_DURATION = 7.387876698;
