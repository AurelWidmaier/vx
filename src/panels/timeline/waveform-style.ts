/**
 * Zentrale Einstellungen der Tonlinie (Wellenform). Größen in CSS-Pixeln; gezeichnet wird in
 * Gerätepixeln (gerundet), damit Balken bei jeder Bildschirmskalierung scharf bleiben.
 * Farben kommen aus Design-Tokens (`--wave-*` in theme.css) und sind damit per Theme austauschbar.
 */
export const WAVEFORM = {
  /** Balkenbreite und Lücke – fest, unabhängig vom Zoom. Der Zoom ändert nur die Audiozeit je Balken. */
  barWidth: 1,
  barGap: 1,
  /**
   * Unter so vielen Pixeln pro Sekunde Quellzeit (stark herausgezoomt) werden die Säulen zu 1-px-Linien
   * ohne Lücke – lange Dateien wirken dann wie ein feiner Streifen statt eines Balkengewimmels.
   */
  fineBelowPxPerSecond: 12,
  /** Mindesthöhe eines Balkens (auch bei Stille sichtbar). */
  minBarHeight: 1.5,
  /** Luft oben, damit Spitzen und Marker nicht am Clip-Rand kleben (Anteil der Höhe). */
  headroom: 0.88,
  baselineHeight: 1,
  /** Standard-Skala „leicht logarithmisch“: Höhe = Pegel^gamma (−6 dB ≈ 71 %, −20 dB ≈ 32 %). */
  softGamma: 0.5,
  /** dB-Skala (umschaltbar): Untergrenze in dBFS. */
  dbFloor: -48,
  /** Leise Aufnahmen werden auf das Dateimaximum normalisiert, aber höchstens um diesen Faktor (+12 dB). */
  normalizeMaxBoost: 4,
  /** Clip-Lautstärke verändert die Balkenhöhe mit. */
  scaleWithGain: true,
  /** Peak-Marker: Höhe der orangen Kappe, Mindestbreite (etwas breiter als die feinen Linien) und Mindestabstand. */
  markerCapHeight: 3,
  markerMinWidth: 3,
  markerMinGapPx: 14,
} as const;

export interface WaveformColors {
  barTop: string;
  barBottom: string;
  baseline: string;
  marker: string;
}

const FALLBACK: WaveformColors = {
  barTop: "#5adbd8", // tokens-ok (Rückfall, falls CSS fehlt)
  barBottom: "#2fc8c8", // tokens-ok
  baseline: "#8ae8e4", // tokens-ok
  marker: "#f59e0b", // tokens-ok
};

/** Liest die Farb-Tokens am Element (Theme), mit Rückfallwerten. */
export function readWaveformColors(el: Element): WaveformColors {
  const style = getComputedStyle(el);
  const get = (token: string, fallback: string) => style.getPropertyValue(token).trim() || fallback;
  return {
    barTop: get("--wave-bar-top", FALLBACK.barTop),
    barBottom: get("--wave-bar", FALLBACK.barBottom),
    baseline: get("--wave-baseline", FALLBACK.baseline),
    marker: get("--wave-marker", FALLBACK.marker),
  };
}

export type WaveformScale = "soft" | "db";

/** Pegel (linear, 0..1 nach Normalisierung/Gain) → relative Balkenhöhe 0..1. */
export function levelToHeight(level: number, scale: WaveformScale): number {
  const a = Math.min(1, Math.max(0, level));
  if (scale === "soft") return Math.pow(a, WAVEFORM.softGamma);
  if (a <= 0) return 0;
  return Math.max(0, 1 - (20 * Math.log10(a)) / WAVEFORM.dbFloor);
}

/**
 * Säulenraster in Gerätepixeln. Bewusst ganzzahlig: Balken liegen exakt auf Pixeln (scharf), und
 * ihre Breite hängt nie vom Zoom ab.
 */
export function barGrid(
  pxPerSourceSecond: number,
  dpr: number,
): { bar: number; pitch: number; fine: boolean } {
  const fine = pxPerSourceSecond < WAVEFORM.fineBelowPxPerSecond;
  const bar = Math.max(1, Math.round((fine ? 1 : WAVEFORM.barWidth) * dpr));
  const gap = fine ? 0 : Math.max(1, Math.round(WAVEFORM.barGap * dpr));
  return { bar, pitch: bar + gap, fine };
}
