import type { ScopeMatrix, ScopeScale } from "./scope-settings";

/**
 * Rechnungen der Scopes, die ohne GPU laufen: Koeffizienten, Zielfelder des Vektorskops,
 * Beschriftung und die Auswertung der Zähler (`summarizeStats`, für Claude und Tests).
 * Werte sind immer codiert (Rec.709-OETF, 0..1 = 0..100 IRE), so wie das Bild ausgegeben wird.
 */

/** Luma-Koeffizienten Kr/Kb (BT.601, BT.709, BT.2020). */
export function matrixCoeffs(m: ScopeMatrix): { kr: number; kb: number } {
  switch (m) {
    case "601":
      return { kr: 0.299, kb: 0.114 };
    case "2020":
      return { kr: 0.2627, kb: 0.0593 };
    default:
      return { kr: 0.2126, kb: 0.0722 };
  }
}

/** RGB (codiert) → Y, Cb, Cr (Cb/Cr ±0,5). */
export function toYCbCr(
  [r, g, b]: readonly [number, number, number],
  m: ScopeMatrix,
): [number, number, number] {
  const { kr, kb } = matrixCoeffs(m);
  const y = kr * r + (1 - kr - kb) * g + kb * b;
  return [y, (b - y) / (2 * (1 - kb)), (r - y) / (2 * (1 - kr))];
}

/** Winkel im Vektorskop (Grad, gegen den Uhrzeigersinn ab +Cb) – wie `atan2(Cr, Cb)`. */
export function vectorAngle(cb: number, cr: number): number {
  const a = (Math.atan2(cr, cb) * 180) / Math.PI;
  return a < 0 ? a + 360 : a;
}

/**
 * Chroma am Rand des Vektorskops. Cb/Cr reichen bis ±0,5, voll gesättigte Primärfarben liegen
 * aber weiter außen (Grün ≈ 0,6) – mit 0,66 passen auch die 100-%-Zielfelder mit Rand ins Bild.
 */
export const VECTOR_RANGE = 0.66;

/** Hautton-Linie (Grad), zwischen Rot und Gelb – übliche Lage in Profi-Scopes. */
export const SKIN_LINE_DEG = 123;

/**
 * HLS-Vektorskop: Farbton als Winkel, Sättigung als Abstand. Rot liegt dort, wo es im
 * YUV-Vektorskop liegt (≈ 103°), damit beide Ansichten gleich gelesen werden.
 */
export const HLS_RED_DEG = 103;

/** HSL (Farbton 0–360, Sättigung/Helligkeit 0–1) aus codiertem RGB (abgeschnitten auf 0..1). */
export function toHsl([r0, g0, b0]: readonly [number, number, number]): [number, number, number] {
  const [r, g, b] = [r0, g0, b0].map((v) => Math.min(1, Math.max(0, v)));
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-6) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return [h < 0 ? h + 360 : h, Math.min(1, s), l];
}

/** Ort im Vektorskop (x = Cb, y = Cr nach oben, Rand bei ±0,5) für YUV bzw. HLS. */
export function vectorPoint(
  rgb: readonly [number, number, number],
  mode: "yuv" | "hls",
  m: ScopeMatrix,
): [number, number] {
  if (mode === "yuv") {
    const [, cb, cr] = toYCbCr(rgb, m);
    return [cb, cr];
  }
  const [h, s] = toHsl(rgb);
  const a = ((HLS_RED_DEG + h) * Math.PI) / 180;
  return [0.5 * s * Math.cos(a), 0.5 * s * Math.sin(a)];
}

export type TargetColor = "R" | "Mg" | "B" | "Cy" | "G" | "Yl";
const PRIMARIES: Record<TargetColor, [number, number, number]> = {
  R: [1, 0, 0],
  Mg: [1, 0, 1],
  B: [0, 0, 1],
  Cy: [0, 1, 1],
  G: [0, 1, 0],
  Yl: [1, 1, 0],
};

/** Zielfelder der Farbbalken (100 % und 75 %) im Vektorskop. */
export function vectorTargets(
  mode: "yuv" | "hls",
  m: ScopeMatrix,
): { name: TargetColor; full: [number, number]; bars75: [number, number] }[] {
  return (Object.keys(PRIMARIES) as TargetColor[]).map((name) => {
    const c = PRIMARIES[name];
    const c75 = c.map((v) => v * 0.75) as [number, number, number];
    return {
      name,
      full: vectorPoint(c, mode, m),
      // HLS: 75-%-Balken haben dieselbe Sättigung – Zielfeld auf halber Strecke wäre irreführend.
      bars75: mode === "yuv" ? vectorPoint(c75, mode, m) : vectorPoint(c, mode, m),
    };
  });
}

/** Codewert (Beschriftung rechts) zu einem codierten Wert; `null` bei Skala IRE (nur links). */
export function codeLabel(v: number, scale: ScopeScale, legal: boolean): string | null {
  if (scale === "ire") return null;
  const [lo, hi] =
    scale === "8bit" ? (legal ? [16, 235] : [0, 255]) : legal ? [64, 940] : [0, 1023];
  return String(Math.round(lo + v * (hi - lo)));
}

/**
 * Linien der Pegelachse alle 10 IRE (wie Lumetri): links IRE, rechts Codewerte der Skala.
 * Float reicht von −20 bis 120 IRE.
 */
export function levelTicks(
  scale: ScopeScale,
  legal: boolean,
  float: boolean,
): { at: number; ire: string; code: string | null; edge: boolean }[] {
  const ticks: { at: number; ire: string; code: string | null; edge: boolean }[] = [];
  const [from, to] = float ? [-2, 12] : [0, 10];
  for (let i = from; i <= to; i++) {
    const at = i / 10;
    ticks.push({
      at,
      ire: String(i * 10),
      code: codeLabel(at, scale, legal),
      edge: i === 0 || i === 10,
    });
  }
  return ticks;
}

/** Sichtbarer Wertebereich der Pegelachse (Float: −20 bis 120 IRE). */
export function levelRange(float: boolean): [number, number] {
  return float ? [-0.2, 1.2] : [0, 1];
}

// ---------------------------------------------------------------------------------------------
// Zähler-Aufbau (gleich im Compute-Shader, siehe `scopes.ts`)

/** Histogramm-Klassen je Kanal (0,2 IRE; mehr passt nicht in den Workgroup-Speicher). */
export const HIST_BINS = 512;
/** 4 × `HIST_BINS` Histogramm-Klassen (R, G, B, Y), Werte auf 0..1 abgeschnitten. */
export const S_HIST = 0;
/** Unter 0 / über 1 je Kanal (R, G, B, Y), vor dem Abschneiden: 8 Zähler. */
export const S_RANGE = S_HIST + 4 * HIST_BINS;
/** 3 Tonbereiche (Luma < ⅓, < ⅔, Rest) × (Anzahl, ΣR, ΣG, ΣB) in Festkomma × 256. */
export const S_ZONES = S_RANGE + 8;
export const ZONE_FIXED = 256;
/** Sättigung (Chroma/0,5) in 64 Klassen. */
export const S_SAT = S_ZONES + 12;
export const SAT_BINS = 64;
/** Farbwinkel im Vektorskop in 5°-Klassen, nur sichtbar gesättigte Bildpunkte. */
export const S_HUE = S_SAT + SAT_BINS;
export const HUE_BINS = 72;
/** Chroma, ab der ein Bildpunkt im Farbwinkel zählt (Anteil des Rands). */
export const HUE_MIN_CHROMA = 0.06;
/** Anzahl gezählter Bildpunkte. */
export const S_TOTAL = S_HUE + HUE_BINS;
/** Größte Histogramm-Klasse je Kanal ohne die Ränder (Normierung der Anzeige). */
export const S_HMAX = S_TOTAL + 1;
export const STATS_WORDS = S_HMAX + 4;

/** Messwerte eines Bildes (Pegel in IRE 0–100, Anteile in Prozent). */
export interface ScopeStats {
  pixels: number;
  luma: { mean: number; p1: number; p5: number; p50: number; p95: number; p99: number };
  /** Anteil auf 0 bzw. 100 IRE (oder darüber hinaus) je Kanal. */
  clipped: {
    shadows: { r: number; g: number; b: number; luma: number };
    highlights: { r: number; g: number; b: number; luma: number };
  };
  /** Außerhalb 0–100 IRE vor dem Abschneiden der Ausgabe (nur Float sichtbar). */
  outOfRange: { below: number; above: number };
  /** Mittelwerte R/G/B gesamt und je Tonbereich; `balance` = R−G und B−G (IRE). */
  channels: {
    all: ChannelMean;
    shadows: ChannelMean | null;
    midtones: ChannelMean | null;
    highlights: ChannelMean | null;
  };
  /** Sättigung als Anteil des Vektorskop-Rands (100 = Rand). */
  saturation: { mean: number; p50: number; p95: number; above75: number };
  /** Farbwinkel gesättigter Bildpunkte: Anteil nahe der Hautton-Linie und deren Lage. */
  skin: { share: number; meanAngle: number | null; offsetDeg: number | null };
}

export interface ChannelMean {
  r: number;
  g: number;
  b: number;
  share: number;
  balance: { rMinusG: number; bMinusG: number };
}

const round = (v: number, digits = 1) => {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
};

/** Wert (0..1), unter dem `q` (0..1) aller Bildpunkte liegen. */
function percentile(hist: ArrayLike<number>, offset: number, bins: number, q: number): number {
  let total = 0;
  for (let i = 0; i < bins; i++) total += hist[offset + i];
  if (total === 0) return 0;
  const goal = q * total;
  let acc = 0;
  for (let i = 0; i < bins; i++) {
    acc += hist[offset + i];
    if (acc >= goal) return i / (bins - 1);
  }
  return 1;
}

/** Wertet die Zähler des Compute-Shaders aus (Prozent/IRE, eine Nachkommastelle). */
export function summarizeStats(s: ArrayLike<number>): ScopeStats {
  const total = Math.max(1, s[S_TOTAL]);
  const pct = (n: number) => round((100 * n) / total, 2);
  const hist = (ch: number, i: number) => s[S_HIST + ch * HIST_BINS + i];
  const ire = (v: number) => round(v * 100);
  let lumaSum = 0;
  for (let i = 0; i < HIST_BINS; i++) lumaSum += hist(3, i) * (i / (HIST_BINS - 1));
  const p = (q: number) => ire(percentile(s, S_HIST + 3 * HIST_BINS, HIST_BINS, q));
  const under = (ch: number) => s[S_RANGE + ch];
  const over = (ch: number) => s[S_RANGE + 4 + ch];
  // Werte außerhalb 0..1 liegen (abgeschnitten) schon in der ersten bzw. letzten Klasse.
  const low = (ch: number) => pct(hist(ch, 0));
  const high = (ch: number) => pct(hist(ch, HIST_BINS - 1));
  const zone = (z: number): ChannelMean | null => {
    const base = S_ZONES + z * 4;
    const n = s[base];
    if (n === 0) return null;
    const [r, g, b] = [1, 2, 3].map((k) => (100 * s[base + k]) / ZONE_FIXED / n);
    return {
      r: round(r),
      g: round(g),
      b: round(b),
      share: pct(n),
      balance: { rMinusG: round(r - g), bMinusG: round(b - g) },
    };
  };
  const zones = [zone(0), zone(1), zone(2)];
  // Gesamtmittel aus den drei Bereichen (gewichtet).
  const n = zones.reduce((a, z, i) => a + (z ? s[S_ZONES + i * 4] : 0), 0);
  const all = [1, 2, 3].map((k) => {
    let sum = 0;
    for (let z = 0; z < 3; z++) sum += s[S_ZONES + z * 4 + k];
    return n > 0 ? (100 * sum) / ZONE_FIXED / n : 0;
  });
  let satSum = 0;
  let satTotal = 0;
  let above75 = 0;
  for (let i = 0; i < SAT_BINS; i++) {
    const c = s[S_SAT + i];
    satSum += c * ((i + 0.5) / SAT_BINS);
    satTotal += c;
    if (i >= 0.75 * SAT_BINS) above75 += c;
  }
  // Hautton: gesättigte Bildpunkte zwischen 100° und 150° (Rot … Gelb), Kreismittel der Winkel.
  let skinCount = 0;
  let sx = 0;
  let sy = 0;
  let hueTotal = 0;
  for (let i = 0; i < HUE_BINS; i++) {
    const c = s[S_HUE + i];
    hueTotal += c;
    const deg = (i + 0.5) * (360 / HUE_BINS);
    if (deg < 100 || deg > 150) continue;
    skinCount += c;
    sx += c * Math.cos((deg * Math.PI) / 180);
    sy += c * Math.sin((deg * Math.PI) / 180);
  }
  const meanAngle = skinCount > 0 ? vectorAngle(sx, sy) : null;
  return {
    pixels: s[S_TOTAL],
    luma: {
      mean: ire(lumaSum / total),
      p1: p(0.01),
      p5: p(0.05),
      p50: p(0.5),
      p95: p(0.95),
      p99: p(0.99),
    },
    clipped: {
      shadows: { r: low(0), g: low(1), b: low(2), luma: low(3) },
      highlights: { r: high(0), g: high(1), b: high(2), luma: high(3) },
    },
    outOfRange: {
      below: pct(Math.max(under(0), under(1), under(2))),
      above: pct(Math.max(over(0), over(1), over(2))),
    },
    channels: {
      all: {
        r: round(all[0]),
        g: round(all[1]),
        b: round(all[2]),
        share: 100,
        balance: { rMinusG: round(all[0] - all[1]), bMinusG: round(all[2] - all[1]) },
      },
      shadows: zones[0],
      midtones: zones[1],
      highlights: zones[2],
    },
    saturation: {
      mean: round(satTotal > 0 ? (100 * satSum) / satTotal : 0),
      p50: round(100 * percentile(s, S_SAT, SAT_BINS, 0.5)),
      p95: round(100 * percentile(s, S_SAT, SAT_BINS, 0.95)),
      above75: pct(above75),
    },
    skin: {
      share: hueTotal > 0 ? round((100 * skinCount) / total, 2) : 0,
      meanAngle: meanAngle === null ? null : round(meanAngle),
      offsetDeg: meanAngle === null ? null : round(meanAngle - SKIN_LINE_DEG),
    },
  };
}
