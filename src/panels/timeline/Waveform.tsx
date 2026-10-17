import { useEffect, useRef } from "react";
import { FLICKS_PER_SECOND } from "../../editor/time";
import { PEAKS_PER_SECOND } from "../../engine/waveforms";

/** Breiter als das zeichnen wir nicht; das Canvas wird per CSS auf Clipbreite gestreckt. */
const MAX_CANVAS_WIDTH = 4096;

interface Props {
  peaks: Uint8Array;
  /** Quellzeit am Clip-Anfang (Flicks). */
  sourceIn: number;
  /** Clip-Länge auf der Timeline (Flicks). */
  duration: number;
  speed: number;
  gainDb: number;
  width: number;
  height: number;
}

/**
 * Waveform des Clip-Ausschnitts: je Pixelspalte die größte Spitze im zugehörigen Quellbereich,
 * gespiegelt um die Mitte. Lautstärke des Clips skaliert die Höhe (wie man es hört).
 */
export function Waveform({ peaks, sourceIn, duration, speed, gainDb, width, height }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const w = Math.max(1, Math.min(Math.round(width * devicePixelRatio), MAX_CANVAS_WIDTH));
  const h = Math.max(1, Math.round(height * devicePixelRatio));

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = getComputedStyle(canvas).getPropertyValue("--waveform").trim() || "#9fe0b0";
    const gain = Math.pow(10, gainDb / 20);
    const startPeak = (sourceIn / FLICKS_PER_SECOND) * PEAKS_PER_SECOND;
    const peaksPerColumn = ((duration * speed) / FLICKS_PER_SECOND) * (PEAKS_PER_SECOND / w);
    for (let x = 0; x < w; x++) {
      const from = Math.floor(startPeak + x * peaksPerColumn);
      const to = Math.max(from + 1, Math.floor(startPeak + (x + 1) * peaksPerColumn));
      let max = 0;
      for (let i = from; i < to && i < peaks.length; i++) max = Math.max(max, peaks[i]);
      const amp = Math.min(1, (max / 255) * gain);
      const bar = Math.max(1, amp * h * 0.9);
      ctx.fillRect(x, (h - bar) / 2, 1, bar);
    }
  }, [peaks, sourceIn, duration, speed, gainDb, w, h]);

  return <canvas ref={ref} className="waveform" width={w} height={h} />;
}
