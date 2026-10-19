import type { MediaAsset } from "@vx/shared-types";
import { useRef } from "react";
import { useUi } from "../../app/ui-store";
import { useWaveform } from "../../engine/waveforms";
import { AudioWaveform } from "./AudioWaveform";
import { useVisibleSpan } from "./use-visible-span";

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
  /**
   * Speed Ramp: `sourceStart`/`secondsPerPx` zählen dann in Ausgabezeit des Clips, diese Funktion
   * bildet sie auf Quellzeit ab (s → s). Ohne: Quellzeit linear.
   */
  mapTime?: (t: number) => number;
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
  mapTime,
}: Props) {
  const wave = useWaveform(asset);
  const scale = useUi((s) => (s.waveformLog ? "db" : "linear"));
  const anchor = useRef<HTMLDivElement>(null);
  const width = duration * pxPerSecond;
  const visible = useVisibleSpan(width, clipLeft);

  return (
    <div ref={anchor} className={`waveform-anchor waveform-anchor--${placement}`}>
      {wave && (
        <AudioWaveform
          peaks={wave.peaks}
          sourceStart={sourceStart}
          secondsPerPx={speed / pxPerSecond}
          width={width}
          visibleFrom={visible.from}
          visibleTo={visible.to}
          gain={Math.pow(10, gainDb / 20)}
          scale={scale}
          mapTime={mapTime}
        />
      )}
    </div>
  );
}
