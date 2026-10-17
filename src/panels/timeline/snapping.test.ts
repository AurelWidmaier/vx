import { describe, expect, it } from "vitest";
import { FLICKS_PER_SECOND as SEC } from "../../editor/time";
import { SNAP_PX, snapDelta } from "./snapping";

describe("timeline snapping", () => {
  const pps = 100; // 8 px = 0,08 s Reichweite

  it("snaps the nearest point onto the nearest target and reports where", () => {
    // Clip 0–2 s um 2,95 s verschoben → Ende landet bei 4,95 s, Ziel 5 s ist 5 px entfernt.
    const r = snapDelta(2.95 * SEC, [0, 2 * SEC], [5 * SEC, 9 * SEC], pps);
    expect(r).toEqual({ delta: 3 * SEC, at: 5 * SEC });
  });

  it("leaves the delta alone outside the snap distance", () => {
    const delta = 2.8 * SEC; // Ende bei 4,8 s → 20 px vom Ziel
    expect(snapDelta(delta, [0, 2 * SEC], [5 * SEC], 100)).toEqual({ delta, at: null });
  });

  it("prefers real targets over full seconds", () => {
    // Punkt bei 3,03 s: volle Sekunde 3 s ist 3 px weg, Ziel 3,07 s 4 px – das Ziel gewinnt.
    const r = snapDelta(3.03 * SEC, [0], [3.07 * SEC], pps);
    expect(r.at).toBe(3.07 * SEC);
  });

  it("snaps to full seconds only when a second is wide enough", () => {
    expect(snapDelta(3.03 * SEC, [0], [], pps)).toEqual({ delta: 3 * SEC, at: 3 * SEC });
    // Herausgezoomt (20 px/s): keine Sekunden – sonst ließe sich nichts frei legen.
    expect(snapDelta(3.1 * SEC, [0], [], 20)).toEqual({ delta: 3.1 * SEC, at: null });
  });

  it("uses the same pixel distance at every zoom", () => {
    for (const z of [10, 50, 400]) {
      const inside = ((SNAP_PX - 1) / z) * SEC;
      const outside = ((SNAP_PX + 1) / z) * SEC;
      expect(snapDelta(10 * SEC + inside, [0], [10 * SEC], z).at).toBe(10 * SEC);
      expect(snapDelta(10 * SEC + outside, [0], [10 * SEC], z).at).not.toBe(10 * SEC);
    }
  });
});
