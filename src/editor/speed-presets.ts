import type { Clip, CurveMode, SpeedPoint } from "@vx/shared-types";
import { newId } from "./new-project";

/** Punkt einer Vorlage (ohne ID; x = Anteil der Quellstrecke). */
export interface PresetPoint {
  x: number;
  speed: number;
  mode?: CurveMode;
}

/** Vorlagen für Speed Ramps (eigene Kurven, angelehnt an gängige Schnittmuster). */
export interface SpeedPreset {
  /** zugleich i18n-Schlüssel unter `speedPresets.` */
  id: string;
  points: PresetPoint[];
}

export const SPEED_PRESETS: readonly SpeedPreset[] = [
  // Montage: normal, in der Mitte kurz schnell
  {
    id: "montage",
    points: [
      { x: 0, speed: 1 },
      { x: 0.35, speed: 1 },
      { x: 0.5, speed: 3 },
      { x: 0.65, speed: 1 },
      { x: 1, speed: 1 },
    ],
  },
  // Held: schnell – Zeitlupe im Höhepunkt – schnell
  {
    id: "hero",
    points: [
      { x: 0, speed: 3 },
      { x: 0.4, speed: 3 },
      { x: 0.5, speed: 0.4 },
      { x: 0.6, speed: 3 },
      { x: 1, speed: 3 },
    ],
  },
  // Bullet: sehr schnell, langes Zeitlupen-Plateau in der Mitte
  {
    id: "bullet",
    points: [
      { x: 0, speed: 4 },
      { x: 0.45, speed: 0.25 },
      { x: 0.55, speed: 0.25 },
      { x: 1, speed: 4 },
    ],
  },
  // Sprung rein: schnell anfangen, dann normal
  {
    id: "jumpIn",
    points: [
      { x: 0, speed: 5 },
      { x: 0.3, speed: 1 },
      { x: 1, speed: 1 },
    ],
  },
  // Sprung raus: normal, am Ende schnell
  {
    id: "jumpOut",
    points: [
      { x: 0, speed: 1 },
      { x: 0.7, speed: 1 },
      { x: 1, speed: 5 },
    ],
  },
];

/** Vorlagen-Punkte → Modell-Punkte mit neuen IDs. */
export function presetPoints(points: readonly PresetPoint[]): SpeedPoint[] {
  return points.map((p) => ({ id: newId("sp"), x: p.x, speed: p.speed, mode: p.mode ?? "smooth" }));
}

/** Welche Vorlage entspricht der Kurve des Clips (für den Haken)? */
export function matchingPreset(clip: Clip): string | null {
  if (clip.type !== "media" || clip.timeMap.kind !== "curve") return null;
  const points = clip.timeMap.points;
  const same = (p: SpeedPreset) =>
    p.points.length === points.length &&
    p.points.every(
      (q, i) =>
        Math.abs(q.x - points[i].x) < 1e-6 &&
        Math.abs(q.speed - points[i].speed) < 1e-6 &&
        (q.mode ?? "smooth") === points[i].mode,
    );
  return SPEED_PRESETS.find(same)?.id ?? null;
}
