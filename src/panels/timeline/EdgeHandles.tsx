import type { Clip } from "@vx/shared-types";
import { useUi } from "../../app/ui-store";
import { beginRoll, beginTrim } from "./clip-drag";
import { edgeZones } from "./edge-zones";

/**
 * Unsichtbare Greifzonen über den Clipkanten einer Spur (Trimmen, Rollen am Schnitt). Eigene Elemente
 * statt Teile des Clips: so reichen sie über die Kante hinaus und haben je einen eigenen Mauszeiger.
 */
export function EdgeHandles({
  clips,
  toX,
}: {
  clips: readonly Clip[];
  toX: (flicks: number) => number;
}) {
  const tool = useUi((s) => s.tool);
  return edgeZones(clips, toX, tool).map((z) => (
    <span
      key={`${z.kind}:${z.clipId}`}
      className={`edge-zone edge-zone--${z.kind}`}
      style={{ left: z.left, width: z.width }}
      data-edge={z.kind}
      onPointerDown={(e) => {
        // Rechts-/Mitteltaste gehören der Spur darunter (Menü, Hand).
        if (e.button !== 0) return;
        e.stopPropagation(); // sonst beginnt auf der Spur zusätzlich ein Auswahlrahmen
        const el = e.currentTarget;
        if (z.kind === "roll") beginRoll(e.nativeEvent, z.clipId, el);
        else {
          beginTrim(e.nativeEvent, z.clipId, z.kind === "trim-start" ? "start" : "end", el);
        }
      }}
    />
  ));
}
