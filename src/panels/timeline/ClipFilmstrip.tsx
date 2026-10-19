import type { MediaAsset } from "@vx/shared-types";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ensureFilmstrip, layoutTiles, useFilmstrip } from "../../engine/filmstrips";
import { useVisibleSpan } from "./use-visible-span";

interface Props {
  asset: MediaAsset;
  /** Quellzeit am linken Clip-Rand (s). */
  sourceStart: number;
  /** Clip-Länge auf der Timeline (s). */
  duration: number;
  speed: number;
  pxPerSecond: number;
  /** Linke Clip-Kante in der Timeline (CSS-px) – ändert sie sich, wird neu gemessen. */
  clipLeft: number;
  /**
   * Speed Ramp: `sourceStart`/`secondsPerPx` zählen dann in Ausgabezeit des Clips, diese Funktion
   * bildet sie auf Quellzeit ab (s → s). Ohne: Quellzeit linear.
   */
  mapTime?: (t: number) => number;
}

/**
 * Bildstreifen im Bildband eines Videoclips: echte Einzelbilder im Seitenverhältnis, nur der
 * sichtbare Ausschnitt wird gezeichnet. Bis das Sprite da ist, bleibt das Posterbild (Hintergrund
 * des Bands) sichtbar.
 */
export function ClipFilmstrip({
  asset,
  sourceStart,
  duration,
  speed,
  pxPerSecond,
  clipLeft,
  mapTime,
}: Props) {
  const anchor = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [bandHeight, setBandHeight] = useState(0);
  const strip = useFilmstrip(asset);
  const width = duration * pxPerSecond;
  const visible = useVisibleSpan(width, clipLeft);

  useEffect(() => ensureFilmstrip(asset), [asset]);

  useLayoutEffect(() => {
    const el = anchor.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setBandHeight(entry.contentRect.height));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !strip || bandHeight <= 0 || pxPerSecond <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const { meta, image } = strip;
    const layout = layoutTiles({
      meta,
      bandHeight,
      clipWidth: width,
      visibleFrom: visible.from,
      visibleTo: visible.to,
      sourceStart,
      secondsPerPx: speed / pxPerSecond,
      dpr,
      mapTime,
    });
    const w = Math.max(1, layout.width);
    const h = Math.max(1, Math.round(bandHeight * dpr));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    // Wie die Tonlinie: CSS-Größe = Pixel/dpr und auf das Gerätepixelraster geschoben (scharf).
    canvas.style.width = `${w / dpr}px`;
    canvas.style.height = `${h / dpr}px`;
    canvas.style.left = `${layout.left / dpr}px`;
    canvas.style.transform = "";
    const box = canvas.getBoundingClientRect();
    const dx = (Math.round(box.left * dpr) - box.left * dpr) / dpr;
    const dy = (Math.round(box.top * dpr) - box.top * dpr) / dpr;
    canvas.style.transform = `translate(${dx}px, ${dy}px)`;

    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingQuality = "high";
    for (const tile of layout.tiles) {
      const sx = (tile.index % meta.columns) * meta.tileWidth;
      const sy = Math.floor(tile.index / meta.columns) * meta.tileHeight;
      ctx.drawImage(image, sx, sy, meta.tileWidth, meta.tileHeight, tile.x, 0, tile.width, h);
    }
  }, [strip, bandHeight, width, visible, sourceStart, speed, pxPerSecond, mapTime]);

  return (
    <div ref={anchor} className="filmstrip-anchor">
      {strip && <canvas ref={canvasRef} className="filmstrip" />}
    </div>
  );
}
