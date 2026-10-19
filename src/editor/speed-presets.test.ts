import type { Clip, SpeedPoint } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import {
  BUILTIN_SPEED_PRESETS,
  CUSTOM_PRESET,
  NONE_PRESET,
  curveIsModified,
  parsePresetFile,
  presetPoints,
  resetTarget,
  selectedPresetId,
  serializePresetFile,
  validPresetPoints,
} from "./speed-presets";
import { speedFunction } from "./timemap";

const clipWith = (timeMap: Extract<Clip, { type: "media" }>["timeMap"]): Clip =>
  ({ type: "media", timeMap }) as Clip;
const curve = (points: SpeedPoint[], basePresetId?: string) =>
  clipWith({ kind: "curve", points, frameBlend: "none", ...(basePresetId && { basePresetId }) });

describe("speed presets", () => {
  it("ships all named presets, each valid", () => {
    expect(BUILTIN_SPEED_PRESETS.map((p) => p.id)).toEqual([
      "custom",
      "wave",
      "doubleWave",
      "slowDip",
      "jump",
      "rampDown",
      "rampUp",
    ]);
    for (const p of BUILTIN_SPEED_PRESETS) expect(validPresetPoints(p.points)).toBe(true);
  });

  // Formen aus der Bildvorlage (abgelesen, siehe Plan): Stichproben der weichen Kurve.
  it("presets hit the shapes read from the reference image", () => {
    const at = (id: string) => {
      const p = BUILTIN_SPEED_PRESETS.find((q) => q.id === id);
      if (!p) throw new Error(id);
      return speedFunction(presetPoints(p.points));
    };
    const near = (v: number, want: number) =>
      expect(Math.log10(v)).toBeCloseTo(Math.log10(want), 2);
    near(at("wave")(0.1), 1);
    near(at("wave")(0.44), 4.1);
    near(at("wave")(0.69), 0.25);
    near(at("wave")(0.9), 1);
    near(at("doubleWave")(0.28), 3);
    near(at("doubleWave")(0.485), 0.3);
    near(at("doubleWave")(0.69), 3);
    near(at("slowDip")(0.2), 2.9);
    near(at("slowDip")(0.5), 0.28);
    near(at("jump")(0.2), 0.35);
    near(at("jump")(0.5), 3.2);
    near(at("rampDown")(0.2), 3.16);
    near(at("rampDown")(0.8), 1);
    near(at("rampUp")(0.2), 1);
    near(at("rampUp")(0.8), 3.16);
  });

  it("parses files leniently and rejects newer versions", () => {
    const file = {
      schemaVersion: 1,
      presets: [
        {
          id: "user-a",
          name: "A",
          points: [
            { x: 0, speed: 1 },
            { x: 1, speed: 2, mode: "hold" },
          ],
        },
        {
          id: "bad",
          points: [
            { x: 0.1, speed: 1 },
            { x: 1, speed: 1 },
          ],
        },
        {
          id: "range",
          points: [
            { x: 0, speed: 50 },
            { x: 1, speed: 1 },
          ],
        },
      ],
    };
    const parsed = parsePresetFile(file);
    expect(parsed?.map((p) => p.id)).toEqual(["user-a"]);
    expect(parsePresetFile(JSON.parse(serializePresetFile(parsed ?? [])))).toEqual(parsed);
    expect(parsePresetFile({ schemaVersion: 2, presets: [] })).toBeNull();
  });

  it("marks the tile: none, the preset itself, or custom after an edit", () => {
    expect(selectedPresetId(clipWith({ kind: "constant", speed: 2 }), [])).toBe(NONE_PRESET);
    const wave = BUILTIN_SPEED_PRESETS.find((p) => p.id === "wave");
    if (!wave) throw new Error("wave");
    const pts = presetPoints(wave.points);
    expect(selectedPresetId(curve(pts, "wave"), [])).toBe("wave");
    expect(curveIsModified(curve(pts, "wave"), [])).toBe(false);
    const edited = pts.map((p, i) => (i === 2 ? { ...p, speed: 5 } : p));
    expect(selectedPresetId(curve(edited, "wave"), [])).toBe(CUSTOM_PRESET);
    expect(curveIsModified(curve(edited, "wave"), [])).toBe(true);
    // Zurücksetzen stellt die Herkunft wieder her; ohne Herkunft die flache Vorlage
    expect(resetTarget(curve(edited, "wave"), []).id).toBe("wave");
    expect(resetTarget(curve(edited), []).id).toBe(CUSTOM_PRESET);
    // eigene Vorlagen zählen genauso
    const mine = { id: "user-x", name: "X", points: wave.points };
    expect(selectedPresetId(curve(pts, "user-x"), [mine])).toBe("user-x");
  });
});
