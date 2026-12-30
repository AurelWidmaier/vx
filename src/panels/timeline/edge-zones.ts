import type { Clip } from "@vx/shared-types";
import type { TimelineTool } from "../../app/ui-store";

/** Greifzone im Clip an jeder Kante (bei schmalen Clips höchstens ein Viertel). */
export const EDGE_INNER_PX = 10;
/** So weit reicht sie über die Kante hinaus, wenn daneben Platz ist. */
export const EDGE_OUTER_PX = 6;
/** Halbe Breite der Rollen-Zone auf einem Schnitt: Auswahl- bzw. Trimmen-Werkzeug. */
const ROLL_HALF_PX = { select: 3, trim: 8 };

export interface EdgeZone {
  kind: "trim-start" | "trim-end" | "roll";
  /** Clip, dessen Kante gegriffen wird (beim Rollen: der linke). */
  clipId: string;
  left: number;
  width: number;
}

/**
 * Greifzonen einer Spur (px ab Spuranfang). Sie überlappen sich nie: liegen zwei Clips aneinander,
 * sitzt genau auf dem Schnitt eine schmale Rollen-Zone, links und rechts davon das Trimmen je Clip.
 */
export function edgeZones(
  clips: readonly Clip[],
  toX: (flicks: number) => number,
  tool: TimelineTool,
): EdgeZone[] {
  if (tool !== "select" && tool !== "trim") return [];
  const zones: EdgeZone[] = [];
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  const width = (c: Clip) => toX(c.duration);
  const rollHalf = (a: Clip, b: Clip) => Math.min(ROLL_HALF_PX[tool], width(a) / 6, width(b) / 6);
  sorted.forEach((clip, i) => {
    const prev = sorted.at(i - 1);
    const next = sorted.at(i + 1);
    const x0 = toX(clip.start);
    const x1 = x0 + width(clip);
    const inner = Math.min(EDGE_INNER_PX, width(clip) / 4);

    const left = i > 0 ? prev : undefined;
    if (left && left.start + left.duration === clip.start) {
      const half = rollHalf(left, clip);
      zones.push({ kind: "roll", clipId: left.id, left: x0 - half, width: 2 * half });
      zones.push({ kind: "trim-start", clipId: clip.id, left: x0 + half, width: inner });
    } else {
      const gap = left ? (x0 - toX(left.start + left.duration)) / 2 : x0;
      const outer = Math.min(EDGE_OUTER_PX, Math.max(0, gap));
      zones.push({
        kind: "trim-start",
        clipId: clip.id,
        left: x0 - outer,
        width: outer + inner,
      });
    }

    if (next && next.start === clip.start + clip.duration) {
      const half = rollHalf(clip, next);
      zones.push({
        kind: "trim-end",
        clipId: clip.id,
        left: x1 - half - inner,
        width: inner,
      });
    } else {
      const gap = next ? (toX(next.start) - x1) / 2 : Infinity;
      zones.push({
        kind: "trim-end",
        clipId: clip.id,
        left: x1 - inner,
        width: inner + Math.min(EDGE_OUTER_PX, Math.max(0, gap)),
      });
    }
  });
  return zones;
}
