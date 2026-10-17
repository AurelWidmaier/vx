import { describe, expect, it } from "vitest";
import {
  PEAK_ORANGE_FROM,
  PEAK_RED_FROM,
  barGrid,
  barSegments,
  layoutWaveform,
  levelToHeight,
} from "./waveform-style";

/** Gemessen in timeline-ziel.png bzw. der Vorgabe: Balkenhöhe → [orange, rot]. */
const MEASURED: Record<number, Record<number, [number, number]>> = {
  16: { 14: [0, 0], 15: [1, 0], 16: [1, 1] },
  35: { 30: [0, 0], 31: [1, 0], 32: [2, 0], 33: [3, 0], 34: [3, 1], 35: [3, 2] },
};

describe("waveform colour zones", () => {
  for (const band of [16, 35]) {
    it(`matches the measured pixel counts for band ${band} px, every bar height`, () => {
      const table = MEASURED[band];
      const firstColoured = Math.min(...Object.keys(table).map(Number));
      for (let h = 0; h <= band; h++) {
        const s = barSegments(h, band);
        expect(s.base + s.orange + s.red).toBe(h);
        const want = table[h] ?? (h < firstColoured ? [0, 0] : undefined);
        expect(want, `Höhe ${h} fehlt in der Tabelle`).toBeDefined();
        expect([s.orange, s.red], `Band ${band}, Höhe ${h}`).toEqual(want);
      }
    });
  }

  it("colours exactly the pixel rows whose lower edge reaches the threshold (any band)", () => {
    for (let band = 4; band <= 80; band++) {
      const s = barSegments(band, band); // voller Balken: alle Zeilen prüfen
      let orange = 0;
      let red = 0;
      for (let r = 0; r < band; r++) {
        if (r >= PEAK_RED_FROM * band - 1e-9) red++;
        else if (r >= PEAK_ORANGE_FROM * band - 1e-9) orange++;
      }
      expect([s.orange, s.red], `Band ${band}`).toEqual([orange, red]);
    }
  });

  it("clamps bars to the band", () => {
    expect(barSegments(-3, 16)).toEqual({ base: 0, orange: 0, red: 0 });
    expect(barSegments(99, 16)).toEqual(barSegments(16, 16));
  });
});

describe("waveform bars", () => {
  it("uses a 1 px bar + 1 px gap raster at every scaling", () => {
    expect(barGrid(1)).toEqual({ bar: 1, pitch: 2 });
    expect(barGrid(1.25)).toEqual({ bar: 1, pitch: 2 });
    expect(barGrid(2)).toEqual({ bar: 2, pitch: 4 });
  });

  it("draws the absolute amplitude linearly, nothing for silence", () => {
    const cols = Float32Array.from([0, 0.5, 1, 0.94, 0.0001]);
    const bars = layoutWaveform({ cols, bar: 1, pitch: 2, height: 16, gain: 1, scale: "linear" });
    expect(bars.map((b) => [b.x, b.height])).toEqual([
      [2, 8],
      [4, 16],
      [6, 15],
    ]);
    expect(bars[1]).toMatchObject({ orange: 1, red: 1, base: 14 });
    expect(bars[2]).toMatchObject({ orange: 1, red: 0, base: 14 });
  });

  it("applies the clip volume and clips at full scale", () => {
    const cols = Float32Array.from([0.25, 0.8]);
    const bars = layoutWaveform({ cols, bar: 1, pitch: 2, height: 16, gain: 2, scale: "linear" });
    expect(bars.map((b) => b.height)).toEqual([8, 16]);
  });

  it("keeps the dB scale as an option", () => {
    expect(levelToHeight(1, "db")).toBe(1);
    expect(levelToHeight(0, "db")).toBe(0);
    expect(levelToHeight(0.1, "db")).toBeGreaterThan(levelToHeight(0.1, "linear"));
  });
});
