import { describe, expect, it } from "vitest";
import {
  HIST_BINS,
  levelTicks,
  S_HIST,
  S_HUE,
  S_RANGE,
  S_SAT,
  S_TOTAL,
  S_ZONES,
  SKIN_LINE_DEG,
  STATS_WORDS,
  summarizeStats,
  toHsl,
  toYCbCr,
  vectorAngle,
  vectorPoint,
  vectorTargets,
  ZONE_FIXED,
} from "./scope-math";
import { DEFAULT_SCOPE_SETTINGS, sanitize, type ScopeSettings } from "./scope-settings";

describe("YCbCr and vectorscope", () => {
  it("puts BT.709 primaries at their usual angles", () => {
    const angle = (rgb: [number, number, number]) => {
      const [, cb, cr] = toYCbCr(rgb, "709");
      return Math.round(vectorAngle(cb, cr));
    };
    expect(angle([1, 0, 0])).toBe(103);
    expect(angle([1, 1, 0])).toBe(175);
    expect(angle([0, 0, 1])).toBe(355);
    // Hautton liegt zwischen Rot und Gelb.
    expect(SKIN_LINE_DEG).toBeGreaterThan(angle([1, 0, 0]));
    expect(SKIN_LINE_DEG).toBeLessThan(angle([1, 1, 0]));
  });

  it("keeps gray at the center in every matrix", () => {
    for (const m of ["601", "709", "2020"] as const) {
      const [y, cb, cr] = toYCbCr([0.4, 0.4, 0.4], m);
      expect(y).toBeCloseTo(0.4, 9);
      expect(cb).toBeCloseTo(0, 9);
      expect(cr).toBeCloseTo(0, 9);
    }
  });

  it("reaches the edge with pure blue (Cb = 0.5)", () => {
    expect(toYCbCr([0, 0, 1], "709")[1]).toBeCloseTo(0.5, 9);
    expect(toYCbCr([1, 0, 0], "601")[2]).toBeCloseTo(0.5, 9);
  });

  it("places red at the same angle in HLS as in YUV", () => {
    const [x, y] = vectorPoint([1, 0, 0], "hls", "709");
    expect(Math.round(vectorAngle(x, y))).toBe(103);
    expect(Math.hypot(x, y)).toBeCloseTo(0.5, 9);
  });

  it("scales 75 % bar targets toward the center in YUV only", () => {
    const yuv = vectorTargets("yuv", "709").find((t) => t.name === "G");
    const hls = vectorTargets("hls", "709").find((t) => t.name === "G");
    expect(yuv?.bars75[0]).toBeCloseTo((yuv?.full[0] ?? 0) * 0.75, 9);
    expect(hls?.bars75).toEqual(hls?.full);
  });

  it("converts to HSL", () => {
    expect(toHsl([1, 0, 0])).toEqual([0, 1, 0.5]);
    expect(toHsl([0, 0.5, 0.5])[0]).toBeCloseTo(180, 9);
    expect(toHsl([0.3, 0.3, 0.3])[1]).toBe(0);
  });
});

describe("level ticks", () => {
  it("labels IRE left and codes right, every 10 IRE", () => {
    const full = levelTicks("8bit", false, false);
    expect(full).toHaveLength(11);
    expect(full[10]).toMatchObject({ ire: "100", code: "255", edge: true });
    const legal = levelTicks("10bit", true, false);
    expect(legal[0].code).toBe("64");
    expect(legal[10].code).toBe("940");
    expect(levelTicks("ire", false, false)[5].code).toBeNull();
  });

  it("spans -20 to 120 IRE in float mode", () => {
    const f = levelTicks("8bit", false, true);
    expect(f[0]).toMatchObject({ ire: "-20", code: "-51" });
    expect(f[f.length - 1]).toMatchObject({ ire: "120", code: "306" });
  });
});

/** Zähler wie der Compute-Shader sie für ein Bild aus Bildpunkten liefern würde. */
function countPixels(pixels: [number, number, number][]): Uint32Array {
  const s = new Uint32Array(STATS_WORDS);
  for (const raw of pixels) {
    const [y] = toYCbCr(raw, "709");
    const bin = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * (HIST_BINS - 1));
    [...raw, y].forEach((v, ch) => {
      s[S_HIST + ch * HIST_BINS + bin(v)]++;
      if (v < -0.002) s[S_RANGE + ch]++;
      if (v > 1.002) s[S_RANGE + 4 + ch]++;
    });
    const c = raw.map((v) => Math.min(1, Math.max(0, v))) as [number, number, number];
    const [y01, cb, cr] = toYCbCr(c, "709");
    const z = y01 < 1 / 3 ? 0 : y01 < 2 / 3 ? 1 : 2;
    s[S_ZONES + z * 4]++;
    raw.forEach(
      (v, k) =>
        (s[S_ZONES + z * 4 + 1 + k] += Math.floor(Math.min(2, Math.max(0, v)) * ZONE_FIXED)),
    );
    const chroma = Math.hypot(cb, cr) / 0.5;
    s[S_SAT + Math.min(63, Math.floor(chroma * 64))]++;
    if (chroma > 0.06) s[S_HUE + Math.min(71, Math.floor(vectorAngle(cb, cr) / 5))]++;
  }
  s[S_TOTAL] = pixels.length;
  return s;
}

describe("summarizeStats", () => {
  it("reads luma percentiles and clipping", () => {
    const pixels: [number, number, number][] = [
      ...Array.from({ length: 90 }, (): [number, number, number] => [0.5, 0.5, 0.5]),
      ...Array.from({ length: 10 }, (): [number, number, number] => [1.2, 1.2, 1.2]),
    ];
    const s = summarizeStats(countPixels(pixels));
    expect(s.pixels).toBe(100);
    // Klassenbreite 100 / (HIST_BINS − 1) IRE.
    expect(s.luma.p50).toBeCloseTo(50, 0);
    expect(s.luma.p99).toBe(100);
    expect(s.clipped.highlights.luma).toBe(10);
    expect(s.outOfRange.above).toBe(10);
    expect(s.clipped.shadows.r).toBe(0);
  });

  it("reports channel balance per tonal range", () => {
    const pixels: [number, number, number][] = [
      ...Array.from({ length: 50 }, (): [number, number, number] => [0.1, 0.1, 0.2]),
      ...Array.from({ length: 50 }, (): [number, number, number] => [0.9, 0.85, 0.85]),
    ];
    const s = summarizeStats(countPixels(pixels));
    expect(s.channels.shadows?.balance.bMinusG).toBeCloseTo(10, 0);
    expect(s.channels.highlights?.balance.rMinusG).toBeCloseTo(5, 0);
    expect(s.channels.midtones).toBeNull();
  });

  it("finds skin tones near the skin line", () => {
    // Typischer Hautton (sRGB ≈ #d9a07a): Winkel nahe 123°.
    const skin: [number, number, number] = [0.85, 0.63, 0.48];
    const s = summarizeStats(countPixels(Array.from({ length: 20 }, () => skin)));
    expect(s.skin.share).toBe(100);
    expect(Math.abs(s.skin.offsetDeg ?? 99)).toBeLessThan(10);
    expect(s.saturation.mean).toBeGreaterThan(10);
  });

  it("handles an empty count", () => {
    const s = summarizeStats(new Uint32Array(STATS_WORDS));
    expect(s.pixels).toBe(0);
    expect(s.skin.meanAngle).toBeNull();
  });
});

describe("scope settings", () => {
  it("falls back to defaults for unknown values", () => {
    const s = sanitize({
      ...DEFAULT_SCOPE_SETTINGS,
      views: ["histogram", "bogus", "waveform"],
      matrix: "999",
      intensity: 99,
    } as unknown as ScopeSettings);
    expect(s.views).toEqual(["waveform", "histogram"]);
    expect(s.matrix).toBe("709");
    expect(s.intensity).toBe(4);
  });
});
