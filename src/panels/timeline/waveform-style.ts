/**
 * Zentrale Einstellungen der Tonlinie (Wellenform), gemessen an `docs/ui-reference/timeline-ziel.png`.
 * Größen in CSS-Pixeln; gezeichnet wird in Gerätepixeln (gerundet), damit Balken bei jeder
 * Bildschirmskalierung scharf bleiben. Farben kommen aus Design-Tokens (`--wave-*` in theme.css).
 */
export const WAVEFORM = {
  /**
   * Raster der Vorlage: 1 px Strich, 1 px Lücke – bei jedem Zoom. Der Zoom ändert nur, wie viel
   * Audiozeit ein Strich zeigt (Maximum je Abschnitt).
   */
  barWidth: 1,
  barGap: 1,
  /** dB-Skala (umschaltbar): Untergrenze in dBFS. */
  dbFloor: -48,
  /** Clip-Lautstärke verändert die Balkenhöhe mit (man sieht, was man hört). */
  scaleWithGain: true,
  /** Hilfslinie (Vorlage) auf halber Bandhöhe; wird in M4 zum Griff für die Clip-Lautstärke. */
  levelLine: 0.5,
} as const;

/**
 * Farbzonen der Balken (Vorlage): Der Teil eines Balkens oberhalb dieser Anteile der Bandhöhe ist
 * orange bzw. rot. Eine Pixelzeile zählt, wenn ihre Unterkante auf oder über der Schwelle liegt.
 */
export const PEAK_ORANGE_FROM = 0.85;
export const PEAK_RED_FROM = 0.93;

export interface WaveformColors {
  bar: string;
  /** Farbzone ab PEAK_ORANGE_FROM … */
  orange: string;
  /** … und ab PEAK_RED_FROM. */
  red: string;
  /** Hilfslinie: Kernzeile sowie die weichen Zeilen darüber/darunter. */
  level: string;
  levelAbove: string;
  levelBelow: string;
}

const FALLBACK: WaveformColors = {
  bar: "#00777e", // tokens-ok (Rückfall, falls CSS fehlt)
  orange: "#f08a34", // tokens-ok
  red: "#ea3223", // tokens-ok
  level: "rgb(255 255 255 / 0.24)", // tokens-ok
  levelAbove: "rgb(255 255 255 / 0.08)", // tokens-ok
  levelBelow: "rgb(255 255 255 / 0.12)", // tokens-ok
};

/** Liest die Farb-Tokens am Element (Theme), mit Rückfallwerten. */
export function readWaveformColors(el: Element): WaveformColors {
  const style = getComputedStyle(el);
  const get = (token: string, fallback: string) => style.getPropertyValue(token).trim() || fallback;
  return {
    bar: get("--wave-bar", FALLBACK.bar),
    orange: get("--wave-marker", FALLBACK.orange),
    red: get("--wave-marker-top", FALLBACK.red),
    level: get("--wave-level", FALLBACK.level),
    levelAbove: get("--wave-level-above", FALLBACK.levelAbove),
    levelBelow: get("--wave-level-below", FALLBACK.levelBelow),
  };
}

/** „linear“ (Standard, Vorlage): Höhe = Amplitude; „db“: logarithmisch, leise Stellen sichtbarer. */
export type WaveformScale = "linear" | "db";

/** Pegel (linear, 0..1, Vollaussteuerung = 1) → Anteil der Bandhöhe 0..1. */
export function levelToHeight(level: number, scale: WaveformScale): number {
  const a = Math.min(1, Math.max(0, level));
  if (scale === "linear") return a;
  if (a <= 0) return 0;
  return Math.max(0, 1 - (20 * Math.log10(a)) / WAVEFORM.dbFloor);
}

/**
 * Säulenraster in Gerätepixeln. Bewusst ganzzahlig: Balken liegen exakt auf Pixeln (scharf), und
 * ihre Breite hängt nie vom Zoom ab.
 */
export function barGrid(dpr: number): { bar: number; pitch: number } {
  const bar = Math.max(1, Math.round(WAVEFORM.barWidth * dpr));
  const gap = Math.max(1, Math.round(WAVEFORM.barGap * dpr));
  return { bar, pitch: bar + gap };
}

/** Zeilen eines Balkens von unten: Grundfarbe, darüber Orange, ganz oben Rot (Gerätepixel). */
export interface BarSegments {
  base: number;
  orange: number;
  red: number;
}

/**
 * Teilt einen Balken (`barPx` hoch, in einem `bandPx` hohen Band) in Farbzonen. Zeile r (von unten,
 * 0-basiert) ist orange ab r ≥ ⌈0,85 · Band⌉ und rot ab r ≥ ⌈0,93 · Band⌉ – genau die Zeilen, deren
 * Unterkante die Schwelle erreicht. Beispiele (gemessen): Band 16 → Höhe 15 = 1 orange, 16 = 1 orange
 * + 1 rot; Band 35 → 31/32/33 = 1/2/3 orange, 34 = 3 + 1 rot, 35 = 3 + 2 rot.
 */
export function barSegments(barPx: number, bandPx: number): BarSegments {
  // Kleiner Abzug gegen Rundungsfehler (0,85 · 20 darf nicht 17,000…1 werden).
  const orangeFrom = Math.ceil(PEAK_ORANGE_FROM * bandPx - 1e-9);
  const redFrom = Math.ceil(PEAK_RED_FROM * bandPx - 1e-9);
  const h = Math.max(0, Math.min(bandPx, barPx));
  const red = Math.max(0, h - redFrom);
  const orange = Math.max(0, Math.min(h, redFrom) - orangeFrom);
  return { base: h - orange - red, orange, red };
}

/** Ein Balken in Gerätepixeln: Lage, Breite, Höhe ab Unterkante und Farbzonen. */
export interface WaveformBar extends BarSegments {
  x: number;
  width: number;
  height: number;
}

export interface WaveformLayoutInput {
  /** Rohpegel 0..1 je Strich (`columnPeaks`, Vollaussteuerung = 1). */
  cols: Float32Array;
  /** Aus `barGrid` (Gerätepixel). */
  bar: number;
  pitch: number;
  /** Bandhöhe in Gerätepixeln (= Vollaussteuerung). */
  height: number;
  /** Clip-Lautstärke (linear). */
  gain: number;
  scale: WaveformScale;
}

/**
 * Balken der Tonlinie: Höhe = absolute Amplitude × Bandhöhe (keine Normalisierung, keine
 * Mindesthöhe – Stille zeichnet nichts), jeder Balken mit seinen Farbzonen.
 */
export function layoutWaveform(o: WaveformLayoutInput): WaveformBar[] {
  const bars: WaveformBar[] = [];
  for (let i = 0; i < o.cols.length; i++) {
    const height = Math.round(levelToHeight(o.cols[i] * o.gain, o.scale) * o.height);
    if (height <= 0) continue;
    bars.push({ x: i * o.pitch, width: o.bar, height, ...barSegments(height, o.height) });
  }
  return bars;
}
