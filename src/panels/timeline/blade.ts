import type { Rational } from "@vx/shared-types";
import { FLICKS_PER_SECOND, snapToFrame } from "../../editor/time";
import { SNAP_PX } from "./snapping";

/**
 * Schnittstelle des Teilen-Werkzeugs aus der Mausposition im Clip: aufs Bildraster gerastet und –
 * bei Einrasten – auf den Abspielkopf, wenn er näher als `SNAP_PX` liegt. `null` an den Clipkanten
 * (dort gibt es nichts zu teilen).
 */
export function bladeTime(p: {
  clipStart: number;
  clipDuration: number;
  offsetPx: number;
  pxPerSecond: number;
  playhead: number;
  snapping: boolean;
  rate: Rational;
}): number | null {
  const raw = p.clipStart + (p.offsetPx / p.pxPerSecond) * FLICKS_PER_SECOND;
  const tolerance = (SNAP_PX / p.pxPerSecond) * FLICKS_PER_SECOND;
  const end = p.clipStart + p.clipDuration;
  const near = p.snapping && Math.abs(raw - p.playhead) <= tolerance;
  const t = snapToFrame(near ? p.playhead : raw, p.rate);
  return t > p.clipStart && t < end ? t : null;
}
