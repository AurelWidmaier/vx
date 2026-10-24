import type { Clip } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import {
  fitChars,
  wordsOnTimeline,
  wordsToCues,
  type Transcript,
  type Word,
} from "./auto-subtitles";
import { FLICKS_PER_SECOND as SEC } from "./time";

const w = (start: number, end: number, text: string): Word => ({ start, end, text, p: 0.9 });

describe("wordsToCues", () => {
  it("breaks at sentence ends, pauses and the character limit", () => {
    const cues = wordsToCues(
      [
        w(0, 0.3, "Hallo"),
        w(0.35, 0.6, "zusammen."),
        w(0.7, 1.0, "Heute"),
        w(1.05, 1.3, "zeige"),
        w(1.35, 1.5, "ich"),
        // Pause ≥ 0,6 s → neuer Untertitel
        w(2.4, 2.8, "etwas"),
        w(2.85, 3.2, "Unglaubliches"),
        w(3.25, 3.5, "Neues"),
      ],
      { maxChars: 20, maxDuration: 3.5, pause: 0.6 },
    );
    expect(cues.map((c) => c.text)).toEqual([
      "Hallo zusammen.",
      "Heute zeige ich",
      "etwas Unglaubliches",
      "Neues",
    ]);
    // Steht bis kurz vor dem nächsten (höchstens +0,5 s).
    expect(cues[0]).toMatchObject({ start: 0, end: 0.7 });
    expect(cues[1].end).toBeCloseTo(2.0);
    expect(cues[3].end).toBeCloseTo(4.0);
  });
});

describe("wordsOnTimeline", () => {
  const transcript: Transcript = {
    language: "de",
    segments: [
      {
        start: 0,
        end: 6,
        text: "eins zwei drei vier",
        words: [w(0.5, 1, "eins"), w(2.2, 2.6, "zwei"), w(4, 4.4, "drei"), w(5.8, 6.2, "vier")],
      },
    ],
  };
  const clip = (sourceIn: number, duration: number, speed: number): Clip => ({
    type: "media",
    id: "c",
    start: 10 * SEC,
    duration: duration * SEC,
    enabled: true,
    effects: [],
    markers: [],
    mediaId: "m",
    stream: "audio",
    sourceIn: sourceIn * SEC,
    timeMap: { kind: "constant", speed },
  });

  it("keeps words inside the source range and maps them to timeline seconds", () => {
    // Quelle 2–6 s auf der Timeline ab 10 s.
    expect(wordsOnTimeline(clip(2, 4, 1), transcript).map((x) => [x.text, x.start])).toEqual([
      ["zwei", 10.2],
      ["drei", 12],
    ]);
  });

  it("follows the clip speed", () => {
    // Doppeltes Tempo: Quelle 2–6 s dauert 2 s auf der Timeline.
    const words = wordsOnTimeline(clip(2, 2, 2), transcript);
    expect(words.map((x) => [x.text, x.start, x.end])).toEqual([
      ["zwei", 10.1, 10.3],
      ["drei", 11, 11.2],
    ]);
  });
});

describe("fitChars", () => {
  it("fits fewer characters in portrait than in landscape", () => {
    // Stil „Untertitel“ (46 px einer 1080er-Fläche): 9:16 → 20 Zeichen, 16:9 → 63.
    expect(fitChars(1080, 1920, 46)).toBe(20);
    expect(fitChars(1920, 1080, 46)).toBe(63);
    expect(fitChars(100, 1920, 200)).toBe(8);
  });
});
