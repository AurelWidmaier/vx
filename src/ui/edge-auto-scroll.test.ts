import { describe, expect, it } from "vitest";
import { EDGE_MAX_SPEED, EDGE_ZONE_PX, edgeScrollSpeed } from "./edge-auto-scroll";

describe("edge auto-scroll speed", () => {
  const [left, right] = [100, 1100];

  it("does not scroll in the middle", () => {
    expect(edgeScrollSpeed(600, left, right)).toBe(0);
    expect(edgeScrollSpeed(left + EDGE_ZONE_PX, left, right)).toBe(0);
    expect(edgeScrollSpeed(right - EDGE_ZONE_PX, left, right)).toBe(0);
  });

  it("gets faster towards the edge, left negative, right positive", () => {
    const a = edgeScrollSpeed(right - EDGE_ZONE_PX / 2, left, right);
    const b = edgeScrollSpeed(right - 4, left, right);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(edgeScrollSpeed(left + 4, left, right)).toBe(-b);
  });

  it("caps at full speed at and beyond the edge", () => {
    expect(edgeScrollSpeed(right, left, right)).toBe(EDGE_MAX_SPEED);
    expect(edgeScrollSpeed(right + 300, left, right)).toBe(EDGE_MAX_SPEED);
    expect(edgeScrollSpeed(left - 300, left, right)).toBe(-EDGE_MAX_SPEED);
  });
});
