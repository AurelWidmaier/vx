import { describe, expect, it } from "vitest";
import { FLICKS_PER_SECOND as SEC } from "../../editor/time";
import { bladeTime } from "./blade";

const base = {
  clipStart: 2 * SEC,
  clipDuration: 4 * SEC,
  pxPerSecond: 100,
  playhead: 0,
  snapping: true,
};

describe("blade tool", () => {
  it("cuts exactly at the mouse position, without frame snapping", () => {
    expect(bladeTime({ ...base, offsetPx: 150 })).toBe(3.5 * SEC);
    expect(bladeTime({ ...base, offsetPx: 101 })).toBe(Math.round(3.01 * SEC)); // zwischen zwei Bildern
  });

  it("snaps to the playhead within 8 px, unless snapping is off", () => {
    const playhead = 4 * SEC;
    expect(bladeTime({ ...base, playhead, offsetPx: 196 })).toBe(playhead);
    expect(bladeTime({ ...base, playhead, offsetPx: 196, snapping: false })).toBe(
      Math.round(3.96 * SEC),
    );
  });

  it("returns null at the clip edges", () => {
    expect(bladeTime({ ...base, offsetPx: 0 })).toBeNull();
    expect(bladeTime({ ...base, offsetPx: 400 })).toBeNull();
  });
});
