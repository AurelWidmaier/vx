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
  /**
   * Spitzen (wie die Vorlage): die obersten Gerätepixel eines einzelnen Strichs eingefärbt – gleiche
   * Breite und Lage wie der Strich, nie ein eigenes Kästchen. Höhe in Gerätepixeln (≤ 2 CSS-px).
   */
  capHeightPx: 2,
  /** Ab dieser angezeigten Höhe (Anteil 0..1) kann ein Strich eine Spitze bekommen. */
  capThreshold: 0.85,
  /** Eine Spitze nur, wenn kein Strich in ±so vielen Strichen höher ist → nie zusammenhängende Blöcke. */
  capMinGapBars: 6,
  /** Rohpegel × Clip-Lautstärke ab hier (≈ −0,2 dBFS) gilt als übersteuert → rote Spitze. */
  clipLevel: 0.98,
} as const;

export interface WaveformColors {
  barTop: string;
  barBottom: string;
  baseline: string;
  marker: string;
  clip: string;
}

const FALLBACK: WaveformColors = {
  barTop: "#5adbd8", // tokens-ok (Rückfall, falls CSS fehlt)
  barBottom: "#2fc8c8", // tokens-ok
  baseline: "#8ae8e4", // tokens-ok
  marker: "#f59e0b", // tokens-ok
  clip: "#ef4444", // tokens-ok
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
    clip: get("--wave-clip", FALLBACK.clip),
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

/** Rechteck in ganzen Gerätepixeln (Canvas-Koordinaten). */
export interface WaveformRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WaveformCap extends WaveformRect {
  /** Index des Strichs, zu dem die Spitze gehört. */
  bar: number;
  kind: "peak" | "clip";
}

export interface WaveformLayoutInput {
  /** Rohpegel 0..1 je Strich (`columnPeaks`), inkl. `margin` Strichen Rand links und rechts. */
  cols: Float32Array;
  /** Randstriche links in `cols` – nur für die Nachbarprüfung, nicht gezeichnet. */
  margin: number;
  /** Zu zeichnende Striche ab `cols[margin]`. */
  count: number;
  /** Strichnummer von `cols[0]` ab linkem Clip-Rand (Raster des ganzen Clips). */
  firstIndex: number;
  /** Aus `barGrid` (Gerätepixel). */
  bar: number;
  pitch: number;
  /** Canvas-Höhe, Grundlinie, nutzbare Höhe, Mindesthöhe – Gerätepixel. */
  height: number;
  baseline: number;
  usable: number;
  minBar: number;
  /** Normalisierung auf das Dateimaximum und Clip-Lautstärke (linear). */
  norm: number;
  gain: number;
  scale: WaveformScale;
}

/**
 * Striche und Spitzen der Tonlinie. Die Spitze entsteht aus genau dem Wert, den ihr Strich anzeigt:
 * Strich ≥ Schwelle und kein höherer Strich in ±`capMinGapBars`. Gleich hohe Striche (z. B. eine lange
 * Übersteuerung bei 100 %) entscheidet die Strichnummer modulo `capMinGapBars + 1` – auf solchen
 * Plateaus sitzt so genau jede 7. Strich eine Spitze statt nur der erste. Die Regel ist lokal und
 * nutzt das Raster des ganzen Clips: Sie hängt nicht vom sichtbaren Ausschnitt ab (beim Scrollen
 * springt nichts) und garantiert den Mindestabstand – nie ein Block.
 */
export function layoutWaveform(o: WaveformLayoutInput): {
  bars: WaveformRect[];
  caps: WaveformCap[];
} {
  const rel = Array.from(o.cols, (v) => levelToHeight(v * o.norm * o.gain, o.scale));
  const bars: WaveformRect[] = [];
  const caps: WaveformCap[] = [];
  const gap = WAVEFORM.capMinGapBars;
  // Zwei Striche mit Abstand ≤ gap haben verschiedene Ränge → bei Gleichstand gewinnt genau einer.
  const rank = (n: number) => (o.firstIndex + n) % (gap + 1);
  for (let i = 0; i < o.count; i++) {
    const j = i + o.margin;
    const h = Math.round(Math.max(o.minBar, rel[j] * o.usable));
    const rect = { x: i * o.pitch, y: o.height - o.baseline - h, width: o.bar, height: h };
    bars.push(rect);
    if (rel[j] < WAVEFORM.capThreshold) continue;
    let isPeak = true;
    for (let n = Math.max(0, j - gap); n <= Math.min(rel.length - 1, j + gap) && isPeak; n++) {
      if (rel[n] > rel[j] || (n !== j && rel[n] === rel[j] && rank(n) < rank(j))) isPeak = false;
    }
    if (!isPeak) continue;
    caps.push({
      ...rect,
      height: Math.min(WAVEFORM.capHeightPx, h),
      bar: i,
      kind: o.cols[j] * o.gain >= WAVEFORM.clipLevel ? "clip" : "peak",
    });
  }
  return { bars, caps };
}
