import type { Clip } from "@vx/shared-types";
import type { CurvePoint } from "./commands/clips";
import { sourceSpan } from "./timemap";

/** Vorlagen für Speed Ramps (eigene Kurven, angelehnt an gängige Schnittmuster). */
export interface SpeedPreset {
  /** zugleich i18n-Schlüssel unter `speedPresets.` */
  id: string;
  points: CurvePoint[];
}

export const SPEED_PRESETS: readonly SpeedPreset[] = [
  // Montage: normal, in der Mitte kurz schnell
  {
    id: "montage",
    points: [
      { at: 0, speed: 1 },
      { at: 0.35, speed: 1 },
      { at: 0.5, speed: 3 },
      { at: 0.65, speed: 1 },
      { at: 1, speed: 1 },
    ],
  },
  // Held: schnell – Zeitlupe im Höhepunkt – schnell
  {
    id: "hero",
    points: [
      { at: 0, speed: 3 },
      { at: 0.4, speed: 3 },
      { at: 0.5, speed: 0.4 },
      { at: 0.6, speed: 3 },
      { at: 1, speed: 3 },
    ],
  },
  // Bullet: sehr schnell, langes Zeitlupen-Plateau in der Mitte
  {
    id: "bullet",
    points: [
      { at: 0, speed: 4 },
      { at: 0.45, speed: 0.25 },
      { at: 0.55, speed: 0.25 },
      { at: 1, speed: 4 },
    ],
  },
  // Sprung rein: schnell anfangen, dann normal
  {
    id: "jumpIn",
    points: [
      { at: 0, speed: 5 },
      { at: 0.3, speed: 1 },
      { at: 1, speed: 1 },
    ],
  },
  // Sprung raus: normal, am Ende schnell
  {
    id: "jumpOut",
    points: [
      { at: 0, speed: 1 },
      { at: 0.7, speed: 1 },
      { at: 1, speed: 5 },
    ],
  },
];

/** Kurvenpunkte eines Clips als Anteil seines Quellbereichs (für Vergleich und Editor). */
export function clipCurvePoints(clip: Clip): CurvePoint[] | null {
  if (clip.type !== "media" || clip.timeMap.kind !== "curve") return null;
  const span = sourceSpan(clip.timeMap, clip.sourceIn, clip.duration);
  if (span <= 0) return null;
  return clip.timeMap.keyframes.map((k) => ({ at: (k.t - clip.sourceIn) / span, speed: k.v }));
}

/** Welche Vorlage entspricht der Kurve des Clips (für den Haken)? Toleranz wegen Bildrundung. */
export function matchingPreset(clip: Clip): string | null {
  const points = clipCurvePoints(clip);
  if (!points) return null;
  const same = (p: SpeedPreset) =>
    p.points.length === points.length &&
    p.points.every(
      (q, i) => Math.abs(q.at - points[i].at) < 0.02 && Math.abs(q.speed - points[i].speed) < 1e-6,
    );
  return SPEED_PRESETS.find(same)?.id ?? null;
}
