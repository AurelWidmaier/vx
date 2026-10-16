import { describe, expect, it } from "vitest";
import { formatRulerLabel, rulerStep } from "./view-store";

describe("timeline ruler", () => {
  it("picks label spacing that fits the zoom level", () => {
    expect(rulerStep(40)).toBe(2); // 2 s × 40 px = 80 px
    expect(rulerStep(800)).toBe(0.1);
    expect(rulerStep(2)).toBe(60);
  });

  it("formats labels", () => {
    expect(formatRulerLabel(0, 2)).toBe("0:00");
    expect(formatRulerLabel(65, 5)).toBe("1:05");
    expect(formatRulerLabel(3725, 60)).toBe("1:02:05");
    expect(formatRulerLabel(1.5, 0.5)).toBe("0:01.5");
  });
});
