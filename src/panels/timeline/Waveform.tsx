import { useEffect, useRef, useState } from "react";
import { useUi } from "../../app/ui-store";
import { FLICKS_PER_SECOND } from "../../editor/time";
import { HOT_DB, CLIP_DB, summarize, type WaveData } from "../../engine/waveforms";

/** Breiter als das zeichnen wir nicht; das Canvas wird per CSS auf Clipbreite gestreckt. */
const MAX_CANVAS_WIDTH = 4096;
/** Balkenraster in CSS-Pixeln: Balken + Lücke (Design-Vorlage: schmale Einzelbalken). */
const BAR_PITCH_PX = 3;
const BAR_GAP_PX = 1;
/** Etwas Luft nach oben, damit farbige Spitzen nicht am Clip-Rand kleben. */
const HEADROOM = 0.92;

interface Props {
  wave: WaveData;
  /** Quellzeit am Clip-Anfang (Flicks). */
  sourceIn: number;
  /** Clip-Länge auf der Timeline (Flicks). */
  duration: number;
  speed: number;
  gainDb: number;
}

/**
 * Waveform des Clip-Ausschnitts im Stil der UI-Vorlage (docs/ui-reference/tonlinie*.png):
 * schmale Balken von unten, Höhe = Spitzenpegel nach Clip-Lautstärke. Nur der Teil eines Balkens
 * über −3 dBFS ist orange, über −0,5 dBFS rot – laute Spitzen und Übersteuerung fallen sofort auf.
 */
export function Waveform({ wave, sourceIn, duration, speed, gainDb }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const log = useUi((s) => s.waveformLog);

  // Tatsächliche Größe messen, damit die Balken pixelgenau (nicht unscharf gestreckt) sind.
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({
        w: Math.max(1, Math.min(Math.round(width * devicePixelRatio), MAX_CANVAS_WIDTH)),
        h: Math.max(1, Math.round(height * devicePixelRatio)),
      });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    const { w, h } = size;
    if (!canvas || !ctx || w === 0) return;
    ctx.clearRect(0, 0, w, h);
    const style = getComputedStyle(canvas);
    const color = (token: string, fallback: string) =>
      style.getPropertyValue(token).trim() || fallback;
    const barColor = color("--wave-bar", "#2fb5b8");
    const hotColor = color("--wave-hot", "#ff9f43");
    const clipColor = color("--wave-clip", "#ff4d4d");
    const gain = Math.pow(10, gainDb / 20);

    // Höhe: linear (echte Amplitude) oder logarithmisch (−48 dB … 0 dB).
    const toHeight = (amp: number) => {
      const a = Math.min(1, amp);
      if (!log) return a;
      const db = a > 0 ? 20 * Math.log10(a) : -Infinity;
      return Math.max(0, (db + 48) / 48);
    };
    const fromDb = (db: number) => Math.pow(10, db / 20);
    const full = h * HEADROOM;
    const hotY = h - toHeight(fromDb(HOT_DB)) * full;
    const clipY = h - toHeight(fromDb(CLIP_DB)) * full;

    // Balkenraster in Canvas-Pixeln (bei gestrecktem Canvas entsprechend schmaler).
    const scaleX = w / Math.max(1, canvas.clientWidth * devicePixelRatio);
    const pitch = Math.max(2, Math.round(BAR_PITCH_PX * devicePixelRatio * scaleX));
    const barWidth = Math.max(
      1,
      pitch - Math.max(1, Math.round(BAR_GAP_PX * devicePixelRatio * scaleX)),
    );
    const startBucket = (sourceIn / FLICKS_PER_SECOND) * wave.bucketsPerSecond;
    const perPixel = ((duration * speed) / FLICKS_PER_SECOND) * (wave.bucketsPerSecond / w);

    for (let x = 0; x < w; x += pitch) {
      const from = Math.floor(startBucket + x * perPixel);
      const to = Math.max(from + 1, Math.floor(startBucket + (x + pitch) * perPixel));
      const s = summarize(wave, from, to);
      const peak = Math.max(-s.min, s.max) * gain;
      if (peak <= 0) continue;
      const top = h - Math.max(1, toHeight(peak) * full);
      ctx.fillStyle = barColor;
      ctx.fillRect(x, top, barWidth, h - top);
      if (top < hotY) {
        ctx.fillStyle = hotColor;
        ctx.fillRect(x, top, barWidth, hotY - top);
      }
      if (top < clipY) {
        ctx.fillStyle = clipColor;
        ctx.fillRect(x, top, barWidth, clipY - top);
      }
    }
  }, [wave, sourceIn, duration, speed, gainDb, size, log]);

  return <canvas ref={ref} className="waveform" width={size.w || 1} height={size.h || 1} />;
}
