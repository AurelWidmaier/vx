import { describe, expect, it } from "vitest";
import { EFFECT_MANIFESTS } from "../engine/effects";
import { HSL_ALL, HSL_RANGES, hueSat, rangeOfColor } from "./hsl";

describe("HSL ranges", () => {
  it("match the manifest parameters in order", () => {
    expect(EFFECT_MANIFESTS["core.hsl"].params.map((p) => p.name)).toEqual(HSL_ALL);
  });

  it("compute hue and saturation", () => {
    expect(hueSat(255, 0, 0)).toEqual({ hue: 0, sat: 1 });
    expect(hueSat(0, 0, 255).hue).toBe(240);
    expect(hueSat(128, 128, 128).sat).toBe(0);
  });

  it("pipette picks the nearest range, none for grey", () => {
    const key = (r: number, g: number, b: number) => {
      const i = rangeOfColor(r, g, b);
      return i === null ? null : HSL_RANGES[i].key;
    };
    expect(key(220, 30, 30)).toBe("red");
    expect(key(240, 140, 30)).toBe("orange");
    expect(key(40, 200, 60)).toBe("green");
    expect(key(30, 80, 220)).toBe("blue");
    expect(key(200, 40, 160)).toBe("magenta");
    expect(key(120, 122, 121)).toBeNull();
  });
});
