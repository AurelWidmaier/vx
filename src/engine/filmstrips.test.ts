import { describe, expect, it } from "vitest";
import { layoutTiles, type TileLayoutInput } from "./filmstrips";

// Hochkant-Video: Kachel 46 × 80 px im Sprite → bei 40 px Bildband 23 CSS-px breit.
const base: TileLayoutInput = {
  meta: { count: 600, interval: 1, columns: 30, tileWidth: 46, tileHeight: 80 },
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
      expect(t.width).toBe(23);
      expect(t.index).toBe(Math.round(i * 23 * 0.1)); // Quellzeit der linken Kante, nächstes Bild
    });
    expect(width).toBe(tiles[tiles.length - 1].x + 23);
  });

  it("does not depend on the visible window (nothing jumps while scrolling)", () => {
    const full = layoutTiles({ ...base, visibleTo: 6000 });
    const part = layoutTiles({ ...base, visibleFrom: 1000, visibleTo: 1700 });
    const k0 = Math.floor(1000 / 23);
    expect(part.left).toBe(k0 * 23);
    part.tiles.forEach((t, i) => {
      const same = full.tiles[k0 + i];
      expect([t.index, t.x + part.left, t.width]).toEqual([same.index, same.x, same.width]);
    });
  });

  it("follows trim and speed, and clamps to the frames that exist", () => {
    const trimmed = layoutTiles({ ...base, sourceStart: 30 });
    expect(trimmed.tiles[0].index).toBe(30);
    const fast = layoutTiles({ ...base, secondsPerPx: 0.2 });
    expect(fast.tiles[10].index).toBe(Math.round(10 * 23 * 0.2));
    const short = layoutTiles({ ...base, meta: { ...base.meta, count: 5 }, visibleTo: 6000 });
    expect(Math.max(...short.tiles.map((t) => t.index))).toBe(4);
  });

  it("cuts the last tile at the clip end instead of squashing it", () => {
    const { width, tiles } = layoutTiles({ ...base, clipWidth: 100, visibleTo: 5000 });
    expect(tiles.length).toBe(5); // 0, 23, 46, 69, 92
    expect(tiles.every((t) => t.width === 23)).toBe(true);
    expect(width).toBe(100);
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
