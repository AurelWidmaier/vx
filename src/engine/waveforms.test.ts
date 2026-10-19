import { describe, expect, it } from "vitest";
import { columnPeaks, detectPeakMarkers, parsePeakPyramid, pickLevel } from "./waveforms";

/** Baut eine `.vxpk`-v3-Datei wie vx-media: Mono, Stufen ×4 ab `base` Samples pro Peak. */
function build(samples: number[], rate = 1000, base = 4, levels = 3): ArrayBuffer {
  const lv: [number, number][][] = [];
  const first: [number, number][] = [];
  for (let i = 0; i < samples.length; i += base) {
    const chunk = samples.slice(i, i + base);
    first.push([Math.min(...chunk), Math.max(...chunk)]);
  }
  lv.push(first);
  for (let l = 1; l < levels; l++) {
    const prev = lv[l - 1];
    const next: [number, number][] = [];
    for (let i = 0; i < prev.length; i += 4) {
      const g = prev.slice(i, i + 4);
      next.push([Math.min(...g.map((x) => x[0])), Math.max(...g.map((x) => x[1]))]);
    }
    lv.push(next);
  }
  const table = 20 + 12 * levels;
  const total = table + lv.reduce((n, l) => n + l.length * 4, 0);
  const buf = new ArrayBuffer(total);
  const v = new DataView(buf);
  "VXPK".split("").forEach((c, i) => v.setUint8(i, c.charCodeAt(0)));
  v.setUint8(4, 3);
  v.setUint8(5, 1);
  v.setUint32(8, rate, true);
  v.setUint32(12, samples.length, true);
  v.setUint8(16, levels);
  let off = table;
  lv.forEach((l, i) => {
    v.setUint32(20 + i * 12, base * 4 ** i, true);
    v.setUint32(24 + i * 12, l.length, true);
    v.setUint32(28 + i * 12, off, true);
    for (const [lo, hi] of l) {
      v.setInt16(off, lo, true);
      v.setInt16(off + 2, hi, true);
      off += 4;
    }
  });
  return buf;
}

describe("peak pyramid", () => {
  // 1 s bei 1000 Hz: Stille, bei 0,5 s ein lauter Ausschlag, bei 0,8 s ein halb so lauter.
  const samples = Array.from({ length: 1000 }, (_, i) =>
    i === 500 ? 32000 : i === 800 ? -16000 : 0,
  );
  const p = parsePeakPyramid(build(samples));

  it("parses header and levels", () => {
    expect(p.sampleRate).toBe(1000);
    expect(p.levels.map((l) => [l.samplesPerPeak, l.count])).toEqual([
      [4, 250],
      [16, 63],
      [64, 16],
    ]);
    expect(p.maxPeak).toBeCloseTo(32000 / 32768);
    expect(() => parsePeakPyramid(new ArrayBuffer(32))).toThrow();
  });

  it("picks the coarsest level that is not stretched", () => {
    expect(pickLevel(p, 2).samplesPerPeak).toBe(4);
    expect(pickLevel(p, 20).samplesPerPeak).toBe(16);
    expect(pickLevel(p, 1000).samplesPerPeak).toBe(64);
  });

  it("re-buckets per column instead of scaling", () => {
    // 10 Säulen à 0,1 s: Spitze in Säule 5, halbe in Säule 8, sonst still.
    const cols = Array.from(columnPeaks(p, 0, 0.1, 10));
    expect(cols[5]).toBeCloseTo(32000 / 32768);
    expect(cols[8]).toBeCloseTo(16000 / 32768);
    expect(cols.filter((c) => c > 0)).toHaveLength(2);
    // Feiner Zoom (1 ms je Säule) ab 0,49 s: nur die Säule um 0,5 s ist laut.
    const fine = Array.from(columnPeaks(p, 0.49, 0.001, 20));
    expect(fine.findIndex((c) => c > 0)).toBeGreaterThanOrEqual(8);
    expect(fine.filter((c) => c > 0).length).toBeLessThanOrEqual(4);
    // Speed Ramp: Säulen in Ausgabezeit, über die Abbildung in Quellzeit (doppelt so schnell →
    // die Spitze bei 0,5 s Quelle liegt in Säule 2 statt 5).
    const ramp = Array.from(columnPeaks(p, 0, 0.1, 5, (t) => 2 * t));
    expect(ramp.findIndex((c) => c > 0.9)).toBe(2);
    // Außerhalb der Datei: still, kein Fehler.
    expect(Array.from(columnPeaks(p, 5, 0.1, 3))).toEqual([0, 0, 0]);
  });

  it("detects distinct peaks with min distance", () => {
    const m = detectPeakMarkers(p, { threshold: 0.4, minDistance: 0.1 });
    expect(m.map((x) => Math.round(x.time * 10) / 10)).toEqual([0.5, 0.8]);
    expect(m[0].strength).toBeCloseTo(1);
    // Höhere Schwelle: nur die lauteste Spitze.
    expect(detectPeakMarkers(p, { threshold: 0.75, minDistance: 0.1 })).toHaveLength(1);
    // Großer Mindestabstand: die leisere in der Nähe entfällt.
    expect(detectPeakMarkers(p, { threshold: 0.4, minDistance: 0.5 })).toHaveLength(1);
  });
});
