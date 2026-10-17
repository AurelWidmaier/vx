import { describe, expect, it } from "vitest";
import {
  FLICKS_PER_SECOND as SEC,
  flicksToFrame,
  formatClipDuration,
  floorToFrame,
  frameToFlicks,
  snapToFrame,
} from "./time";

const NTSC = { num: 30000, den: 1001 };

describe("frontend time math", () => {
  it("matches the exact flick values of vx-core", () => {
    expect(frameToFlicks(1, NTSC)).toBe(23_543_520);
    expect(flicksToFrame(3600 * SEC, NTSC, "floor")).toBe(107_892);
  });

  it("roundtrips frames exactly, also far into a long timeline", () => {
    for (const frame of [0, 1, 29, 30, 1799, 1800, 107_892, 10_000_000]) {
      expect(flicksToFrame(frameToFlicks(frame, NTSC), NTSC, "nearest")).toBe(frame);
    }
  });

  it("snaps and floors to frame boundaries, including negative times", () => {
    const d = SEC / 30;
    expect(snapToFrame(10 * d + d / 4, { num: 30, den: 1 })).toBe(10 * d);
    expect(snapToFrame(10 * d + (3 * d) / 4, { num: 30, den: 1 })).toBe(11 * d);
    expect(floorToFrame(10 * d + (3 * d) / 4, { num: 30, den: 1 })).toBe(10 * d);
    expect(flicksToFrame(-d / 4, { num: 30, den: 1 }, "floor")).toBe(-1);
  });
});

describe("formatClipDuration", () => {
  it("formats hh:mm:ss:ff", () => {
    const r30 = { num: 30, den: 1 };
    expect(formatClipDuration(24 * 705_600_000 + 11 * (705_600_000 / 30), r30)).toBe("00:00:24:11");
    expect(formatClipDuration(3725 * 705_600_000, r30)).toBe("01:02:05:00");
    expect(formatClipDuration(0, { num: 30000, den: 1001 })).toBe("00:00:00:00");
  });
});
