import { describe, expect, it } from "vitest";
import {
  formatRulerLabel,
  minorTicks,
  pageForPlayhead,
  rulerStep,
  wheelZoomFactor,
  zoomAt,
  zoomToFit,
} from "./view-store";

describe("timeline ruler", () => {
  it("picks label spacing that fits the zoom level", () => {
    expect(rulerStep(40)).toBe(2); // 2 s × 40 px = 80 px
    expect(rulerStep(800)).toBe(0.1);
    expect(rulerStep(2)).toBe(60);
  });

  it("formats labels as mm:ss, hours when needed, frames between seconds", () => {
    expect(formatRulerLabel(0, 2)).toBe("00:00");
    expect(formatRulerLabel(65, 5)).toBe("01:05");
    expect(formatRulerLabel(3725, 60)).toBe("1:02:05");
    expect(formatRulerLabel(1.5, 0.5, 30)).toBe("15f");
    expect(formatRulerLabel(2, 0.5, 30)).toBe("00:02");
  });

  it("chooses minor ticks by spacing", () => {
    expect(minorTicks(120)).toBe(10);
    expect(minorTicks(70)).toBe(5);
    expect(minorTicks(30)).toBe(2);
    expect(minorTicks(10)).toBe(1);
  });

  it("fits content to a share of the viewport", () => {
    expect(zoomToFit(20, 1400, 0.35)).toBeCloseTo(24.5);
    expect(zoomToFit(0, 1400, 0.35)).toBe(40);
    expect(zoomToFit(0.1, 1400, 0.9)).toBe(800); // begrenzt
  });
});

describe("zoom smoothing and page follow", () => {
  it("maps wheel deltas to zoom factors symmetrically", () => {
    expect(wheelZoomFactor(-100)).toBeCloseTo(1.197, 2);
    expect(wheelZoomFactor(100) * wheelZoomFactor(-100)).toBeCloseTo(1, 10);
    expect(wheelZoomFactor(-5)).toBeLessThan(1.01); // Trackpad: kleine Schritte
    expect(wheelZoomFactor(-10_000)).toBe(wheelZoomFactor(-300)); // begrenzt
  });

  it("interpolates zoom logarithmically with ease-out", () => {
    expect(zoomAt(10, 160, 0)).toBe(10);
    expect(zoomAt(10, 160, 1)).toBeCloseTo(160, 9);
    // ease-out: nach der halben Zeit schon deutlich mehr als die (logarithmische) Hälfte (40)
    expect(zoomAt(10, 160, 0.5)).toBeGreaterThan(80);
    // monoton, auch beim Auszoomen
    let prev = 160;
    for (let t = 0.1; t <= 1; t += 0.1) {
      const z = zoomAt(160, 10, t);
      expect(z).toBeLessThan(prev);
      prev = z;
    }
  });

  it("flips the page only when the playhead leaves the visible lane", () => {
    expect(pageForPlayhead(500, 0, 1000, 40)).toBeNull();
    expect(pageForPlayhead(980, 0, 1000, 40)).toBe(940);
    expect(pageForPlayhead(100, 400, 1000, 40)).toBe(60); // zurückgesprungen (Loop, Pos1)
    expect(pageForPlayhead(10, 400, 1000, 40)).toBe(0);
  });
});
