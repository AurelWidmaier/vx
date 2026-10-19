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
  /**
   * Speed Ramp: `sourceStart`/`secondsPerPx` zählen dann in Ausgabezeit des Clips, diese Funktion
   * bildet sie auf Quellzeit ab (s → s). Ohne: Quellzeit linear.
   */
  mapTime?: (t: number) => number;
}

/**
 * Tonlinie eines Clips wie die Vorlage: 1-px-Balken mit 1 px Lücke von der Unterkante nach oben
 * (Höhe = Amplitude), oberhalb 85 % / 93 % der Bandhöhe orange bzw. rot, darüber eine halb-
 * durchsichtige Hilfslinie. Beim Zoomen wird aus der Peak-Pyramide neu zusammengefasst (nie
 * gestreckt), und gezeichnet wird nur der sichtbare Ausschnitt.
 */
export function AudioWaveform(props: AudioWaveformProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [height, setHeight] = useState(0);
  const {
    peaks,
    sourceStart,
    secondsPerPx,
    width,
    visibleFrom,
    visibleTo,
    gain,
    scale,
    colors,
    mapTime,
  } = props;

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
    const { bar, pitch } = barGrid(dpr);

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
    const bars = layoutWaveform({
      cols: columnPeaks(peaks, sourceStart + k0 * step, step, count, mapTime),
      bar,
      pitch,
      height: h,
      gain: WAVEFORM.scaleWithGain ? gain : 1,
      scale,
    });

    // Jeder Balken in bis zu drei Rechtecken: oben Rot, darunter Orange, unten die Grundfarbe.
    for (const b of bars) {
      const top = h - b.height;
      if (b.red > 0) {
        ctx.fillStyle = c.red;
        ctx.fillRect(b.x, top, b.width, b.red);
      }
      if (b.orange > 0) {
        ctx.fillStyle = c.orange;
        ctx.fillRect(b.x, top + b.red, b.width, b.orange);
      }
      if (b.base > 0) {
        ctx.fillStyle = c.bar;
        ctx.fillRect(b.x, h - b.base, b.width, b.base);
      }
    }
    // Hilfslinie über den Balken: Kern 24 %, darüber 1 Zeile 8 %, darunter 1 Zeile 12 % (Vorlage).
    const line = Math.max(1, Math.round(dpr));
    const y = Math.round(h * WAVEFORM.levelLine);
    ctx.fillStyle = c.levelAbove;
    ctx.fillRect(0, y - 1, w, 1);
    ctx.fillStyle = c.level;
    ctx.fillRect(0, y, w, line);
    ctx.fillStyle = c.levelBelow;
    ctx.fillRect(0, y + line, w, 1);
  }, [
    peaks,
    sourceStart,
    mapTime,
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
