import type { MediaAsset } from "@vx/shared-types";
import { useLayoutEffect, useRef, useState } from "react";
import { useUi } from "../../app/ui-store";
import { useWaveform } from "../../engine/waveforms";
import { AudioWaveform } from "./AudioWaveform";

/** Zusätzlich gezeichneter Rand links/rechts vom Sichtfenster (CSS-px): kein Aufblitzen beim Scrollen. */
const OVERSCAN_PX = 200;

interface Props {
  asset: MediaAsset;
  /** Quellzeit am linken Clip-Rand (s). */
  sourceStart: number;
  /** Clip-Länge auf der Timeline (s). */
  duration: number;
  speed: number;
  gainDb: number;
  pxPerSecond: number;
  /** Linke Clip-Kante in der Timeline (CSS-px) – ändert sie sich, wird neu gemessen. */
  clipLeft: number;
  /** Lage im Clip: „strip“ = Tonstreifen unten im Videoclip, „fill“ = ganzer Audioclip. */
  placement?: "strip" | "fill";
}

/**
 * Verbindet die Tonlinie mit der Timeline: ermittelt den sichtbaren Ausschnitt des Clips im
 * Scrollbereich und rechnet Trim/Tempo/Zoom in Quellzeit um. Gezeichnet wird in `AudioWaveform`.
 */
export function ClipWaveform({
  asset,
  sourceStart,
  duration,
  speed,
  gainDb,
  pxPerSecond,
  clipLeft,
  placement = "fill",
}: Props) {
  const wave = useWaveform(asset);
  const scale = useUi((s) => (s.waveformLog ? "db" : "soft"));
  const anchor = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState({ from: 0, to: 0 });
  const width = duration * pxPerSecond;

  // Zoom, Verschieben und Trimmen ändern die Lage des Clips → neu messen.
  useLayoutEffect(() => {
    const span = measureSpan(anchor.current, width);
    if (span) setVisible((v) => (v.from === span.from && v.to === span.to ? v : span));
  }, [width, clipLeft]);

  // Beim Scrollen höchstens einmal pro Bild neu messen.
  useLayoutEffect(() => {
    const el = anchor.current;
    const scroller = el?.closest<HTMLElement>(".timeline__scroll");
    if (!scroller) return;
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const span = measureSpan(el, width);
        if (span) setVisible((v) => (v.from === span.from && v.to === span.to ? v : span));
      });
    };
    scroller.addEventListener("scroll", schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", schedule);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [width]);

  return (
    <div ref={anchor} className={`waveform-anchor waveform-anchor--${placement}`}>
      {wave && (
        <AudioWaveform
          peaks={wave.peaks}
          markers={wave.markers}
          sourceStart={sourceStart}
          secondsPerPx={speed / pxPerSecond}
          width={width}
          visibleFrom={visible.from}
          visibleTo={visible.to}
          gain={Math.pow(10, gainDb / 20)}
          scale={scale}
        />
      )}
    </div>
  );
}

/** Sichtbarer Ausschnitt des Clips im Timeline-Scrollbereich (CSS-px ab linkem Clip-Rand). */
function measureSpan(el: HTMLElement | null, width: number): { from: number; to: number } | null {
  const scroller = el?.closest<HTMLElement>(".timeline__scroll");
  if (!el || !scroller) return null;
  const clip = el.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  const from = Math.max(0, Math.floor(view.left - clip.left - OVERSCAN_PX));
  const to = Math.max(from, Math.min(width, Math.ceil(view.right - clip.left + OVERSCAN_PX)));
  return { from, to };
}
