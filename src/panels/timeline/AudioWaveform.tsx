import { useLayoutEffect, useRef, useState } from "react";
import { columnPeaks, type PeakPyramid } from "../../engine/waveforms";
import {
  WAVEFORM,
  barGrid,
  layoutWaveform,
  readWaveformColors,
  type WaveformColors,
  type WaveformScale,
} from "./waveform-style";

export interface AudioWaveformProps {
  peaks: PeakPyramid;
  /** Quellzeit am linken Clip-Rand (s). */
  sourceStart: number;
  /** Quellzeit pro CSS-Pixel (s) = Tempo / Zoom. */
  secondsPerPx: number;
  /** Clip-Breite (CSS-Pixel). */
  width: number;
  /** Sichtbarer Bereich im Clip (CSS-Pixel ab linkem Clip-Rand) – nur der wird gezeichnet. */
  visibleFrom: number;
  visibleTo: number;
  /** Clip-Lautstärke (linear), skaliert die Höhe mit (siehe WAVEFORM.scaleWithGain). */
  gain: number;
  scale: WaveformScale;
  colors?: Partial<WaveformColors>;
}

/**
 * Tonlinie eines Audio-Clips: Säulen fester Breite von unten nach oben, leichter Verlauf, helle
 * Grundlinie; an deutlichen Spitzen sind die obersten Pixel eines Strichs orange (rot = übersteuert). Beim Zoomen wird aus der Peak-Pyramide neu
 * zusammengefasst (nie gestreckt), und gezeichnet wird nur der sichtbare Ausschnitt.
 */
export function AudioWaveform(props: AudioWaveformProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [height, setHeight] = useState(0);
  const { peaks, sourceStart, secondsPerPx, width, visibleFrom, visibleTo, gain, scale, colors } =
    props;

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    // Höhe am Elternelement messen: die Canvas selbst bekommt eine feste, auf Gerätepixel gerundete Höhe.
    const parent = canvas.parentElement ?? canvas;
    const observer = new ResizeObserver(([entry]) => setHeight(entry.contentRect.height));
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || height <= 0 || secondsPerPx <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const { bar, pitch } = barGrid(1 / secondsPerPx, dpr);

    // Sichtbare Säulen (Raster ab linkem Clip-Rand, damit es beim Scrollen nicht flimmert).
    const total = Math.ceil((width * dpr) / pitch);
    const k0 = Math.max(0, Math.floor((visibleFrom * dpr) / pitch));
    const k1 = Math.min(total, Math.ceil((visibleTo * dpr) / pitch));
    const count = Math.max(0, k1 - k0);
    const w = Math.max(1, count * pitch);
    const h = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    // CSS-Größe = exakt Pixel/dpr: sonst skaliert der Browser die Canvas (z. B. 18 → 17,75 Zeilen
    // bei 125 %) und Striche wie Spitzen verschwimmen.
    canvas.style.width = `${w / dpr}px`;
    canvas.style.height = `${h / dpr}px`;
    canvas.style.left = `${(k0 * pitch) / dpr}px`;
    // Auf das Gerätepixelraster schieben (waagerecht und senkrecht): Clip und Tonband liegen oft auf
    // Bruchteilen von Gerätepixeln.
    canvas.style.transform = "";
    const box = canvas.getBoundingClientRect();
    const dx = (Math.round(box.left * dpr) - box.left * dpr) / dpr;
    const dy = (Math.round(box.top * dpr) - box.top * dpr) / dpr;
    canvas.style.transform = `translate(${dx}px, ${dy}px)`;

    ctx.clearRect(0, 0, w, h);
    if (count === 0) return;
    const c = { ...readWaveformColors(canvas), ...colors };
    const step = (pitch / dpr) * secondsPerPx; // Quellzeit je Säule
    // Rand für die Nachbarprüfung der Spitzen (Clip-Grenzen begrenzen ihn).
    const m0 = Math.min(k0, WAVEFORM.capMinGapBars);
    const m1 = Math.min(total - k1, WAVEFORM.capMinGapBars);
    const base = Math.max(1, Math.round(WAVEFORM.baselineHeight * dpr));
    const usable = (h - base) * WAVEFORM.headroom;
    const { bars, caps } = layoutWaveform({
      cols: columnPeaks(peaks, sourceStart + (k0 - m0) * step, step, m0 + count + m1),
      margin: m0,
      count,
      firstIndex: k0 - m0,
      bar,
      pitch,
      height: h,
      baseline: base,
      usable,
      minBar: WAVEFORM.minBarHeight * dpr,
      norm: Math.min(1 / Math.max(peaks.maxPeak, 1e-6), WAVEFORM.normalizeMaxBoost),
      gain: WAVEFORM.scaleWithGain ? gain : 1,
      scale,
    });

    // Erst die Striche, dann ihre obersten Pixel als Spitze – dieselben Rechtecke, Vollfarbe.
    const gradient = ctx.createLinearGradient(0, h - base - usable, 0, h - base);
    gradient.addColorStop(0, c.barTop);
    gradient.addColorStop(1, c.barBottom);
    ctx.fillStyle = gradient;
    for (const r of bars) ctx.fillRect(r.x, r.y, r.width, r.height);
    for (const r of caps) {
      ctx.fillStyle = r.kind === "clip" ? c.clip : c.marker;
      ctx.fillRect(r.x, r.y, r.width, r.height);
    }
    ctx.fillStyle = c.baseline;
    ctx.fillRect(0, h - base, w, base);
  }, [
    peaks,
    sourceStart,
    secondsPerPx,
    width,
    visibleFrom,
    visibleTo,
    gain,
    scale,
    colors,
    height,
  ]);

  return <canvas ref={ref} className="waveform" />;
}
