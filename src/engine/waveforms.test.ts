import { describe, expect, it } from "vitest";
import { levelToken, parseWaveData, summarize } from "./waveforms";

/** Baut eine .vxpk-Datei: Abschnitte je [min, max, rms] pro Kanal. */
function file(buckets: [number, number, number][][]): ArrayBuffer {
  const channels = buckets[0].length;
  const buf = new ArrayBuffer(12 + buckets.length * channels * 3);
  const v = new DataView(buf);
  [..."VXPK"].forEach((c, i) => v.setUint8(i, c.charCodeAt(0)));
  v.setUint8(4, 2);
  v.setUint8(5, channels);
  v.setUint16(6, 400, true);
  v.setUint32(8, buckets.length, true);
  let o = 12;
  for (const b of buckets) {
    for (const [lo, hi, rms] of b) {
      v.setInt8(o++, lo);
      v.setInt8(o++, hi);
      v.setUint8(o++, rms);
    }
  }
  return buf;
}

describe("waveform data", () => {
  it("parses the header and summarizes min/max/rms across channels", () => {
    const w = parseWaveData(
      file([
        [
          [-32, 64, 51],
          [0, 0, 0],
        ],
        [
          [-127, 127, 255],
          [-10, 10, 0],
        ],
      ]),
    );
    expect([w.channels, w.bucketsPerSecond, w.count]).toEqual([2, 400, 2]);
    const first = summarize(w, 0, 1);
    expect(first.min).toBeCloseTo(-32 / 127);
    expect(first.max).toBeCloseTo(64 / 127);
    const both = summarize(w, 0, 2);
    expect([both.min, both.max]).toEqual([-1, 1]);
    // RMS über 4 Werte (0.2, 0, 1, 0) → sqrt((0.04 + 1) / 4)
    expect(both.rms).toBeCloseTo(Math.sqrt(1.04 / 4), 2);
    expect(summarize(w, 5, 9)).toEqual({ min: 0, max: 0, rms: 0 });
  });

  it("rejects other formats", () => {
    expect(() => parseWaveData(new ArrayBuffer(16))).toThrow();
  });

  it("colors only loud tips: orange above -3 dBFS, red above -0.5 dBFS", () => {
    expect(levelToken(0.5)).toBe("--wave-bar"); // -6 dB
    expect(levelToken(0.8)).toBe("--wave-hot"); // -1,9 dB
    expect(levelToken(0.97)).toBe("--wave-clip"); // -0,26 dB
    expect(levelToken(1.4)).toBe("--wave-clip"); // durch Lautstärke übersteuert
  });
});
