import { FLICKS_PER_SECOND } from "../../editor/time";
import { SNAP_PX } from "./snapping";

/**
 * Schnittstelle des Teilen-Werkzeugs aus der Mausposition im Clip – stufenlos (Nutzerwunsch: frei
 * schneiden, kein Einrasten auf Bildgrenzen; Flicks sind ganzzahlig, das Modell erlaubt das).
 * Bei Einrasten (N) zieht nur der Abspielkopf an, wenn er näher als `SNAP_PX` liegt.
 * `null` an den Clipkanten (dort gibt es nichts zu teilen).
 */
export function bladeTime(p: {
  clipStart: number;
  clipDuration: number;
  offsetPx: number;
  pxPerSecond: number;
  playhead: number;
  snapping: boolean;
}): number | null {
  const raw = Math.round(p.clipStart + (p.offsetPx / p.pxPerSecond) * FLICKS_PER_SECOND);
  const tolerance = (SNAP_PX / p.pxPerSecond) * FLICKS_PER_SECOND;
  const t = p.snapping && Math.abs(raw - p.playhead) <= tolerance ? p.playhead : raw;
  return t > p.clipStart && t < p.clipStart + p.clipDuration ? t : null;
}
