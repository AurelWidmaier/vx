import { describe, expect, it } from "vitest";
import { formatAspect, formatBytes, formatDuration, formatFrameRate } from "./format";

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

  it("formats durations", () => {
    const sec = 705_600_000;
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(9.9 * sec)).toBe("0:09");
    expect(formatDuration(754 * sec)).toBe("12:34");
    expect(formatDuration(3723 * sec)).toBe("1:02:03");
  });

  it("formats file sizes compactly per locale", () => {
    expect(formatBytes(0, "de")).toBe("0 B");
    expect(formatBytes(69_000, "de")).toBe("69 KB");
    expect(formatBytes(33_400_000, "de")).toBe("33,4 MB");
    expect(formatBytes(2_200_000_000, "en")).toBe("2.2 GB");
    expect(formatBytes(745_400_000, "de")).toBe("745 MB");
  });
});
