import { describe, expect, it } from "vitest";
import { formatRulerLabel, minorTicks, rulerStep, zoomToFit } from "./view-store";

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
