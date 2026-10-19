import { describe, expect, it } from "vitest";
import { layoutTiles, type TileLayoutInput } from "./filmstrips";

// Kachel 100 × 80 px im Sprite (5:4) → bei 40 px Bildband 50 CSS-px breit (timeline-ziel.png).
const base: TileLayoutInput = {
  meta: { count: 600, interval: 1, columns: 30, tileWidth: 100, tileHeight: 80 },
  bandHeight: 40,
  clipWidth: 6000,
  visibleFrom: 0,
  visibleTo: 1200,
  sourceStart: 0,
  secondsPerPx: 0.1, // 10 px/s
  dpr: 1,
};

describe("filmstrip tile layout", () => {
  it("places contiguous tiles of fixed width, each showing the frame at its left edge", () => {
    const { left, width, tiles } = layoutTiles(base);
    expect(left).toBe(0);
    tiles.forEach((t, i) => {
      if (i > 0) expect(t.x).toBe(tiles[i - 1].x + tiles[i - 1].width);
      expect(t.width).toBe(50);
      expect(t.index).toBe(Math.round(i * 50 * 0.1)); // Quellzeit der linken Kante, nächstes Bild
    });
    expect(width).toBe(tiles[tiles.length - 1].x + 50);
  });

  it("does not depend on the visible window (nothing jumps while scrolling)", () => {
    const full = layoutTiles({ ...base, visibleTo: 6000 });
    const part = layoutTiles({ ...base, visibleFrom: 1000, visibleTo: 1700 });
    const k0 = Math.floor(1000 / 50);
    expect(part.left).toBe(k0 * 50);
    part.tiles.forEach((t, i) => {
      const same = full.tiles[k0 + i];
      expect([t.index, t.x + part.left, t.width]).toEqual([same.index, same.x, same.width]);
    });
  });

  it("follows trim and speed, and clamps to the frames that exist", () => {
    const trimmed = layoutTiles({ ...base, sourceStart: 30 });
    expect(trimmed.tiles[0].index).toBe(30);
    const fast = layoutTiles({ ...base, secondsPerPx: 0.2 });
    expect(fast.tiles[10].index).toBe(Math.round(10 * 50 * 0.2));
    // Speed Ramp: Ausgabezeit → Quellzeit über die Kurve (hier: erste Hälfte doppelt so schnell)
    const ramp = layoutTiles({
      ...base,
      mapTime: (t) => (t < 10 ? 2 * t : 20 + (t - 10)),
    });
    expect(ramp.tiles[2].index).toBe(Math.round(2 * 2 * 50 * 0.1));
    expect(ramp.tiles[20].index).toBe(Math.round(20 + (20 * 50 * 0.1 - 10)));
    const short = layoutTiles({ ...base, meta: { ...base.meta, count: 5 }, visibleTo: 6000 });
    expect(Math.max(...short.tiles.map((t) => t.index))).toBe(4);
  });

  it("cuts the last tile at the clip end instead of squashing it", () => {
    const { width, tiles } = layoutTiles({ ...base, clipWidth: 120, visibleTo: 5000 });
    expect(tiles.length).toBe(3); // 0, 50, 100 – die dritte endet am Clip (120)
    expect(tiles.every((t) => t.width === 50)).toBe(true);
    expect(width).toBe(120);
  });

  it("snaps edges to device pixels without gaps at fractional scaling", () => {
    const { tiles } = layoutTiles({ ...base, dpr: 1.25, bandHeight: 37 });
    tiles.forEach((t, i) => {
      expect(Number.isInteger(t.x) && Number.isInteger(t.width)).toBe(true);
      if (i > 0) expect(t.x).toBe(tiles[i - 1].x + tiles[i - 1].width);
    });
  });

  it("draws nothing outside the clip or without frames", () => {
    expect(layoutTiles({ ...base, visibleFrom: 7000, visibleTo: 8000 }).tiles).toEqual([]);
    expect(layoutTiles({ ...base, meta: { ...base.meta, count: 0 } }).tiles).toEqual([]);
  });
});
