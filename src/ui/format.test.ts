import { describe, expect, it } from "vitest";
import { formatAspect, formatFrameRate } from "./format";

describe("format helpers", () => {
  it("formats frame rates per locale", () => {
    expect(formatFrameRate({ num: 30, den: 1 }, "de")).toBe("30 fps");
    expect(formatFrameRate({ num: 30000, den: 1001 }, "de")).toBe("29,97 fps");
    expect(formatFrameRate({ num: 24000, den: 1001 }, "en")).toBe("23.976 fps");
  });

  it("reduces aspect ratios", () => {
    expect(formatAspect(1080, 1920)).toBe("9:16");
    expect(formatAspect(1920, 1080)).toBe("16:9");
    expect(formatAspect(1080, 1080)).toBe("1:1");
    expect(formatAspect(4096, 2160)).toBe("256:135");
  });
});
