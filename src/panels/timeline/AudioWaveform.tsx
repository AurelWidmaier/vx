import { useLayoutEffect, useRef, useState } from "react";
import { columnPeaks, type PeakPyramid, type WaveMarker } from "../../engine/waveforms";
import {
  WAVEFORM,
  barGrid,
  levelToHeight,
  readWaveformColors,
  type WaveformColors,
  type WaveformScale,
} from "./waveform-style";

export interface AudioWaveformProps {
  peaks: PeakPyramid;
  /** Zeitpunkte (Quellzeit, s) für orange Kappen – Peaks, später auch Beats. */
  markers: WaveMarker[];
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
 * Grundlinie, orange Kappen an deutlichen Spitzen. Beim Zoomen wird aus der Peak-Pyramide neu
 * zusammengefasst (nie gestreckt), und gezeichnet wird nur der sichtbare Ausschnitt.
 */
export function AudioWaveform(props: AudioWaveformProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [height, setHeight] = useState(0);
  const {
    peaks,
    markers,
    sourceStart,
    secondsPerPx,
    width,
    visibleFrom,
    visibleTo,
    gain,
    scale,
    colors,
  } = props;

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => setHeight(entry.contentRect.height));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || height <= 0 || secondsPerPx <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const { bar, pitch, fine } = barGrid(1 / secondsPerPx, dpr);

    // Sichtbare Säulen (Raster ab linkem Clip-Rand, damit es beim Scrollen nicht flimmert).
    const total = Math.ceil((width * dpr) / pitch);
    const k0 = Math.max(0, Math.floor((visibleFrom * dpr) / pitch));
    const k1 = Math.min(total, Math.ceil((visibleTo * dpr) / pitch));
    const count = Math.max(0, k1 - k0);
    const w = Math.max(1, count * pitch);
    const h = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    canvas.style.width = `${w / dpr}px`;
    canvas.style.left = `${(k0 * pitch) / dpr}px`;
    // Auf das Gerätepixelraster schieben: der Clip selbst liegt oft auf Bruchteilen.
    canvas.style.transform = "";
    const left = canvas.getBoundingClientRect().left * dpr;
    canvas.style.transform = `translateX(${(Math.round(left) - left) / dpr}px)`;

    ctx.clearRect(0, 0, w, h);
    if (count === 0) return;
    const c = { ...readWaveformColors(canvas), ...colors };
    const step = (pitch / dpr) * secondsPerPx; // Quellzeit je Säule
    const cols = columnPeaks(peaks, sourceStart + k0 * step, step, count);
    const norm = Math.min(1 / Math.max(peaks.maxPeak, 1e-6), WAVEFORM.normalizeMaxBoost);
    const g = WAVEFORM.scaleWithGain ? gain : 1;
    const base = Math.max(1, Math.round(WAVEFORM.baselineHeight * dpr));
    const usable = (h - base) * WAVEFORM.headroom;
    const minBar = WAVEFORM.minBarHeight * dpr;
    const barHeight = (i: number) =>
      Math.round(Math.max(minBar, levelToHeight(cols[i] * norm * g, scale) * usable));

    const gradient = ctx.createLinearGradient(0, h - base - usable, 0, h - base);
    gradient.addColorStop(0, c.barTop);
    gradient.addColorStop(1, c.barBottom);
    ctx.fillStyle = gradient;
    for (let i = 0; i < count; i++) {
      const bh = barHeight(i);
      ctx.fillRect(i * pitch, h - base - bh, bar, bh);
    }
    ctx.fillStyle = c.baseline;
    ctx.fillRect(0, h - base, w, base);

    // Marker: über den ganzen Clip ausdünnen (nicht nur sichtbar), damit beim Scrollen nichts springt.
    const clipEnd = sourceStart + width * secondsPerPx;
    const minGap = WAVEFORM.markerMinGapPx * secondsPerPx;
    const kept: WaveMarker[] = [];
    for (const m of [...markers].sort((a, b) => b.strength - a.strength)) {
      if (m.time < sourceStart || m.time >= clipEnd) continue;
      if (kept.some((k) => Math.abs(k.time - m.time) < minGap)) continue;
      kept.push(m);
    }
    const cap = Math.max(1, Math.round(WAVEFORM.markerCapHeight * dpr));
    const capWidth = fine ? Math.max(bar, Math.round(WAVEFORM.markerMinWidth * dpr)) : bar;
    ctx.fillStyle = c.marker;
    for (const m of kept) {
      const i = Math.floor((m.time - sourceStart) / step) - k0;
      if (i < 0 || i >= count) continue;
      const top = h - base - barHeight(i);
      ctx.fillRect(i * pitch + Math.floor((bar - capWidth) / 2), top, capWidth, cap);
    }
  }, [
    peaks,
    markers,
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
