import { describe, expect, it } from "vitest";
import { FLICKS_PER_SECOND as SEC } from "../../editor/time";
import { bladeTime } from "./blade";

const base = {
  clipStart: 2 * SEC,
  clipDuration: 4 * SEC,
  pxPerSecond: 100,
  playhead: 0,
  snapping: true,
  rate: { num: 25, den: 1 },
};

describe("blade tool", () => {
  it("cuts at the mouse position on the frame grid", () => {
    expect(bladeTime({ ...base, offsetPx: 152 })).toBe(3.52 * SEC); // 88 Bilder bei 25 fps
    expect(bladeTime({ ...base, offsetPx: 101 })).toBe(3 * SEC); // 3,01 s → Bild 75
  });

  it("snaps to the playhead within 8 px, unless snapping is off", () => {
    const playhead = 4 * SEC;
    expect(bladeTime({ ...base, playhead, offsetPx: 196 })).toBe(playhead);
    expect(bladeTime({ ...base, playhead, offsetPx: 196, snapping: false })).toBe(3.96 * SEC);
  });

  it("returns null at the clip edges", () => {
    expect(bladeTime({ ...base, offsetPx: 0 })).toBeNull();
    expect(bladeTime({ ...base, offsetPx: 400 })).toBeNull();
  });
});
