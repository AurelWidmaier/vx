import { describe, expect, it } from "vitest";
import { parseSubtitles, parseTimestamp, toSrt } from "./srt";

describe("subtitle files", () => {
  it("reads timestamps in SRT and VTT notation", () => {
    expect(parseTimestamp("00:01:02,500")).toBe(62.5);
    expect(parseTimestamp("01:02.5")).toBe(62.5);
    expect(parseTimestamp("1:00:00.040")).toBe(3600.04);
    expect(parseTimestamp("abc")).toBeNull();
  });

  it("parses SRT with markup, CRLF and unsorted cues", () => {
    const srt =
      "\uFEFF2\r\n00:00:03,000 --> 00:00:04,000\r\nZweite\r\n\r\n" +
      "1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Hallo</i>\r\n{\\an8}Welt\r\n\r\n" +
      "3\r\n00:00:05,000 --> 00:00:05,000\r\nleer (Ende = Anfang)\r\n";
    expect(parseSubtitles(srt)).toEqual([
      { start: 1, end: 2.5, text: "Hallo\nWelt" },
      { start: 3, end: 4, text: "Zweite" },
    ]);
  });

  it("parses WebVTT with settings and round-trips to SRT", () => {
    const vtt = "WEBVTT\n\nintro\n00:01.000 --> 00:02.000 line:90%\nGrüße\n";
    const cues = parseSubtitles(vtt);
    expect(cues).toEqual([{ start: 1, end: 2, text: "Grüße" }]);
    expect(parseSubtitles(toSrt(cues))).toEqual(cues);
    expect(toSrt(cues)).toBe("1\n00:00:01,000 --> 00:00:02,000\nGrüße\n");
  });
});
