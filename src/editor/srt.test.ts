import { describe, expect, it } from "vitest";
import { parseSubtitleFile, parseSubtitles, parseTimestamp, toSrt } from "./srt";

describe("lyrics and ASS files", () => {
  it("reads LRC with several stamps per line; end = next line", () => {
    const lrc = "[ar:Band]\n[00:01.00][00:05.50]Refrain\n[00:03.20]Strophe\n";
    expect(parseSubtitleFile("lied.lrc", lrc)).toEqual([
      { start: 1, end: 3.2, text: "Refrain" },
      { start: 3.2, end: 5.5, text: "Strophe" },
      { start: 5.5, end: 8.5, text: "Refrain" },
    ]);
  });

  it("reads ASS dialogue lines with commas, overrides and line breaks", () => {
    const ass =
      "[Script Info]\nTitle: x\n\n[Events]\n" +
      "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n" +
      "Dialogue: 0,0:00:02.00,0:00:03.50,Default,,0,0,0,,{\\b1}Hallo, Welt\\Nzweite Zeile\n" +
      "Comment: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,nicht\n";
    expect(parseSubtitleFile("a.ass", ass)).toEqual([
      { start: 2, end: 3.5, text: "Hallo, Welt\nzweite Zeile" },
    ]);
  });
});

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
