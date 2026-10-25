import { describe, expect, it } from "vitest";
import {
  dragFactor,
  angleDelta,
  clampValue,
  dragToValue,
  formatNumber,
  parseNumber,
  pointerAngle,
  positionToValue,
  snapToDetents,
  snapToStep,
  valueToPosition,
  type NumberSpec,
} from "./value";

const pct: NumberSpec = { min: 0, max: 500, step: 1 };
const db: NumberSpec = { min: -60, max: 20, step: 0.1 };
const speed: NumberSpec = { min: 0.1, max: 100, step: 0.01, scale: "log" };

describe("value logic", () => {
  it("clamps and rounds without float noise", () => {
    expect(clampValue(0.1 + 0.2, db)).toBe(0.3);
    expect(clampValue(-80, db)).toBe(-60);
    expect(snapToStep(12.34, db)).toBe(12.3);
    expect(snapToStep(501, pct)).toBe(500);
  });

  it("formats and parses German and English input", () => {
    expect(formatNumber(1.5, 2, "de")).toBe("1,50");
    expect(formatNumber(1.5, 2, "en")).toBe("1.50");
    expect(formatNumber(1234, 0, "de")).toBe("1234");
    expect(parseNumber("1,5")).toBe(1.5);
    expect(parseNumber(" −6,0 dB")).toBe(-6);
    expect(parseNumber("100%")).toBe(100);
    expect(parseNumber("2.25x")).toBe(2.25);
    expect(parseNumber(".5")).toBe(0.5);
    expect(parseNumber("abc")).toBeNull();
    expect(parseNumber("1,2,3")).toBeNull();
    expect(parseNumber("")).toBeNull();
  });

  it("maps slider positions linearly and logarithmically", () => {
    expect(positionToValue(0.5, pct)).toBe(250);
    expect(valueToPosition(250, pct)).toBe(0.5);
    // Log: 1× liegt bei 1/3 der Spur (0,1 … 100 = drei Zehnerpotenzen).
    expect(valueToPosition(1, speed)).toBeCloseTo(1 / 3);
    expect(positionToValue(2 / 3, speed)).toBeCloseTo(10);
    expect(positionToValue(-1, speed)).toBeCloseTo(0.1);
  });

  it("snaps to detents near them only", () => {
    expect(snapToDetents(1.03, speed, [1, 2, 5])).toBe(1);
    expect(snapToDetents(1.3, speed, [1, 2, 5])).toBe(1.3);
    expect(snapToDetents(2, db, [0])).toBe(2);
    expect(snapToDetents(0.5, db, [0])).toBe(0);
  });

  it("drags by pixels with modifier factor", () => {
    expect(dragToValue(100, 20, pct)).toBe(110);
    expect(dragToValue(0, 20, db, 0.1)).toBe(0.1);
    expect(dragToValue(495, 40, pct)).toBe(500);
  });

  it("computes dial angles without jumps across 0°", () => {
    expect(pointerAngle(0, 0, 0, -10)).toBeCloseTo(0);
    expect(pointerAngle(0, 0, 10, 0)).toBeCloseTo(90);
    expect(pointerAngle(0, 0, -10, 0)).toBeCloseTo(270);
    expect(angleDelta(350, 10)).toBe(20);
    expect(angleDelta(10, 350)).toBe(-20);
    expect(angleDelta(0, 180)).toBe(180);
  });
});

describe("slider drag factor", () => {
  it("is fine with Shift, fast with Alt, 1:1 otherwise", () => {
    expect(dragFactor({ shiftKey: true, altKey: true })).toBe(0.1);
    expect(dragFactor({ shiftKey: false, altKey: true })).toBe(4);
    expect(dragFactor({ shiftKey: false, altKey: false })).toBe(1);
  });
});
