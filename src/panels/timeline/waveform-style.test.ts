import { describe, expect, it } from "vitest";
import { columnPeaks, type PeakLevel, type PeakPyramid } from "../../engine/waveforms";
import { WAVEFORM, barGrid, layoutWaveform, type WaveformLayoutInput } from "./waveform-style";

const RATE = 48_000;
const SECONDS = 20;

/** Peak-Pyramide wie aus der `.vxpk`-Datei (mono, 64·4ⁿ Samples pro Peak) aus einer Hüllkurve 0..1. */
function pyramid(envelope: (t: number) => number): PeakPyramid {
  const fine = 64;
  const count = Math.ceil((SECONDS * RATE) / fine);
  const amp = Float64Array.from({ length: count }, (_, i) =>
    Math.min(1, Math.max(0, envelope((i * fine) / RATE))),
  );
  const levels: PeakLevel[] = [];
  let values = amp;
  for (let spp = fine; spp <= 65_536; spp *= 4) {
    const data = new Int16Array(values.length * 2);
    values.forEach((v, i) => {
      const q = Math.min(32767, Math.round(v * 32768));
      data[i * 2] = -q;
      data[i * 2 + 1] = q;
    });
    levels.push({ samplesPerPeak: spp, count: values.length, data });
    const prev = values;
    values = Float64Array.from({ length: Math.ceil(prev.length / 4) }, (_, i) =>
      Math.max(...prev.slice(i * 4, i * 4 + 4)),
    );
  }
  return {
    sampleRate: RATE,
    channels: 1,
    totalFrames: SECONDS * RATE,
    levels,
    maxPeak: Math.max(...amp),
  };
}

/** Feste Saat: Testergebnisse sind reproduzierbar. */
function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1_664_525 + 1_013_904_223) >>> 0) / 2 ** 32;
}

const db = (d: number) => Math.pow(10, d / 20);
const SIGNALS: Record<string, PeakPyramid> = {
  quiet: pyramid((t) => db(-30) * (0.9 + 0.1 * Math.sin(t * 7))),
  loud: pyramid((t) => db(-3) * (0.5 + 0.5 * Math.abs(Math.sin(t * 3)))),
  clipped: pyramid((t) => (t % 2 < 0.3 ? 1 : 0.4 + 0.2 * Math.sin(t * 13))),
  noise: (() => {
    const r = random(42);
    return pyramid(() => 0.2 + 0.6 * r());
  })(),
  sine: pyramid((t) => 0.8 * Math.abs(Math.sin(t * 2 * Math.PI * 0.7)) * (0.6 + 0.4 * Math.sin(t))),
};

/** Wie `AudioWaveform`: Striche ab `k0`, mit Randstrichen für die Nachbarprüfung. */
function layout(p: PeakPyramid, pxPerSecond: number, dpr: number, k0 = 0, k1?: number) {
  const { bar, pitch } = barGrid(pxPerSecond, dpr);
  const total = Math.floor((SECONDS * pxPerSecond * dpr) / pitch);
  const end = Math.min(total, k1 ?? total);
  const step = pitch / dpr / pxPerSecond;
  const m0 = Math.min(k0, WAVEFORM.capMinGapBars);
  const m1 = Math.min(total - end, WAVEFORM.capMinGapBars);
  const height = Math.round(15 * dpr);
  const input: WaveformLayoutInput = {
    cols: columnPeaks(p, (k0 - m0) * step, step, m0 + (end - k0) + m1),
    margin: m0,
    count: end - k0,
    firstIndex: k0 - m0,
    bar,
    pitch,
    height,
    baseline: Math.round(dpr),
    usable: (height - Math.round(dpr)) * WAVEFORM.headroom,
    minBar: WAVEFORM.minBarHeight * dpr,
    norm: Math.min(1 / p.maxPeak, WAVEFORM.normalizeMaxBoost),
    gain: 1,
    scale: "soft",
  };
  return { ...layoutWaveform(input), bar, pitch };
}

const ZOOMS = [5, 11, 60, 400]; // 5/11 = 1-px-Linien ohne Lücke, 60/400 = Striche mit Lücke

describe("waveform peak caps", () => {
  for (const [name, signal] of Object.entries(SIGNALS)) {
    for (const pps of ZOOMS) {
      for (const dpr of [1, 2]) {
        it(`${name} @ ${pps} px/s, dpr ${dpr}: one bar wide, inside the bar, spaced`, () => {
          const { bars, caps } = layout(signal, pps, dpr);
          let last = -Infinity;
          for (const cap of caps) {
            const b = bars[cap.bar];
            expect(cap.x).toBe(b.x);
            expect(cap.width).toBe(b.width);
            expect(cap.y).toBe(b.y);
            expect(cap.y + cap.height).toBeLessThanOrEqual(b.y + b.height);
            expect(cap.height).toBeGreaterThan(0);
            expect(cap.height / dpr).toBeLessThanOrEqual(2);
            expect(Number.isInteger(cap.x) && Number.isInteger(cap.width)).toBe(true);
            expect(Number.isInteger(cap.y) && Number.isInteger(cap.height)).toBe(true);
            // Mindestabstand: ≥ 6 Striche zwischen zwei Spitzen (≤ 1 Spitze pro Strich folgt daraus).
            expect(cap.bar - last).toBeGreaterThan(WAVEFORM.capMinGapBars);
            last = cap.bar;
            // Lokales Maximum: kein Nachbar im Fenster ist höher.
            const near = bars.slice(
              Math.max(0, cap.bar - WAVEFORM.capMinGapBars),
              cap.bar + WAVEFORM.capMinGapBars + 1,
            );
            expect(Math.max(...near.map((n) => n.height))).toBe(b.height);
          }
        });
      }
    }
  }

  it("marks loud material, never quiet material; overload is red", () => {
    for (const pps of ZOOMS) {
      expect(layout(SIGNALS.quiet, pps, 1).caps).toEqual([]);
      expect(layout(SIGNALS.loud, pps, 1).caps.length).toBeGreaterThan(0);
      expect(layout(SIGNALS.loud, pps, 1).caps.every((c) => c.kind === "peak")).toBe(true);
      expect(layout(SIGNALS.clipped, pps, 1).caps.some((c) => c.kind === "clip")).toBe(true);
    }
  });

  it("long overload (plateau at 100 %): a red cap on every 7th bar, not only the first", () => {
    const full = pyramid(() => 1);
    for (const pps of ZOOMS) {
      const { caps, bars } = layout(full, pps, 1);
      expect(caps.length).toBe(Math.ceil(bars.length / (WAVEFORM.capMinGapBars + 1)));
      expect(
        caps.every((c) => c.kind === "clip" && c.bar % (WAVEFORM.capMinGapBars + 1) === 0),
      ).toBe(true);
      // Ausschnitt mit beliebigem Anfang: dieselben Striche.
      const part = layout(full, pps, 1, 23, 120);
      expect(part.caps.every((c) => (c.bar + 23) % (WAVEFORM.capMinGapBars + 1) === 0)).toBe(true);
    }
  });

  it("does not depend on the visible window (nothing jumps while scrolling)", () => {
    for (const [, signal] of Object.entries(SIGNALS)) {
      const { caps, pitch } = layout(signal, 60, 1);
      const [from, to] = [137, 611];
      const part = layout(signal, 60, 1, from, to);
      const inFull = caps
        .filter((c) => c.bar >= from && c.bar < to)
        .map((c) => [c.bar, c.kind, c.height]);
      expect(part.caps.map((c) => [c.bar + from, c.kind, c.height])).toEqual(inFull);
      expect(part.caps.every((c) => c.x === c.bar * pitch)).toBe(true);
    }
  });
});
