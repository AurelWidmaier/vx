import { useMemo } from "react";
import type { PresetPoint } from "../../editor/speed-presets";
import { HALF_DECADE, curvePath, yOf, type CurveFrame } from "./speed-graph";

const TILE = 77;
// Bildvorlage: Hilfslinien bei 19 / 38,5 / 59 von 77 px → 40 px je Dekade, 1× in der Mitte.
const TILE_FRAME: CurveFrame = { left: 6, width: TILE - 12, mid: TILE / 2, decade: 40 };

/** Mini-Graph einer Vorlagen-Kachel (77 × 77): Hilfslinien + Kurve. */
export function SpeedTileGraph({ points }: { points: readonly PresetPoint[] }) {
  const d = useMemo(() => curvePath(points, TILE_FRAME, 96), [points]);
  const guide = (speed: number) => yOf(TILE_FRAME, speed);
  return (
    <svg className="speed-graph" viewBox={`0 0 ${TILE} ${TILE}`} aria-hidden>
      <line
        className="speed-graph__guide is-dashed"
        x1={0}
        x2={TILE}
        y1={guide(HALF_DECADE)}
        y2={guide(HALF_DECADE)}
      />
      <line className="speed-graph__guide" x1={0} x2={TILE} y1={guide(1)} y2={guide(1)} />
      <line
        className="speed-graph__guide is-dashed"
        x1={0}
        x2={TILE}
        y1={guide(1 / HALF_DECADE)}
        y2={guide(1 / HALF_DECADE)}
      />
      <path className="speed-graph__curve" d={d} />
    </svg>
  );
}
