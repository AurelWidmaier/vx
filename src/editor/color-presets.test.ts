import type { Clip, ProjectFile } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { newEffectInstance } from "../engine/effects";
import {
  applyColorPreset,
  parseColorPresets,
  presetFromClip,
  serializeColorPresets,
  type ColorPreset,
} from "./color-presets";
import { emptyHistory, execute, undo } from "./history";
import { createNewProject } from "./new-project";

function projectWithClip(): { p: ProjectFile; sid: string; clip: Clip } {
  const p = createNewProject("T");
  const sid = p.rootSequenceId;
  const adjust = newEffectInstance("core.grade");
  adjust.params.exposure = { value: 0.3 };
  const clip = {
    type: "media",
    id: "c1",
    start: 0,
    duration: 1000,
    enabled: true,
    effects: [
      newEffectInstance("core.transform"),
      newEffectInstance("core.colorspace"),
      adjust,
      newEffectInstance("core.mask"),
    ],
    markers: [],
    mediaId: "m",
    stream: "video",
    sourceIn: 0,
    timeMap: { kind: "constant", speed: 1 },
  } as Clip;
  p.sequences[sid].tracks[0].clips.push(clip);
  return { p, sid, clip };
}

describe("color presets", () => {
  it("are taken from a clip's color effects only and survive the file round trip", () => {
    const { clip } = projectWithClip();
    const preset = presetFromClip(clip, "p1", "Warm", (fx, name) => {
      const e = clip.effects.find((x) => x.effectId === fx);
      return e?.params[name]?.value ?? 0;
    });
    expect(preset.effects.map((e) => e.effectId)).toEqual(["core.grade"]);
    expect(preset.effects[0].params.exposure).toBe(0.3);
    expect(parseColorPresets(JSON.parse(serializeColorPresets([preset])))).toEqual([preset]);
    expect(parseColorPresets({ schemaVersion: 9, presets: [] })).toBeNull();
  });

  it("applying replaces the color grade in one undo step", () => {
    const { p, sid } = projectWithClip();
    const preset: ColorPreset = {
      id: "p2",
      name: "Kühl",
      effects: [
        { effectId: "core.hsl", enabled: true, params: { blueSat: 0.4, unknown: 1 } },
        { effectId: "core.transform", enabled: true, params: { scale: 3 } },
      ],
    };
    const state = execute(p, emptyHistory(), applyColorPreset(sid, ["c1"], preset));
    if (!state) throw new Error("nichts geändert");
    const effects = state.project.sequences[sid].tracks[0].clips[0].effects;
    // Eingangsfarbraum gehört zur Kamera, die Maske zum Bildausschnitt: beide bleiben stehen
    expect(effects.map((e) => e.effectId)).toEqual([
      "core.transform",
      "core.colorspace",
      "core.mask",
      "core.hsl",
    ]);
    const hsl = effects[3];
    expect(hsl.params.blueSat.value).toBe(0.4);
    expect(hsl.params.redHue.value).toBe(0);
    expect("unknown" in hsl.params).toBe(false);
    // Transform ist kein Farbeffekt: bleibt unverändert
    expect(effects[0].params.scale.value).toBe(1);
    expect(undo(state.project, state.history)?.project).toEqual(p);
  });
});

describe("older color presets", () => {
  it("turn Anpassen into a grade layer like the project migration", () => {
    const [p] =
      parseColorPresets({
        schemaVersion: 1,
        presets: [
          {
            id: "p",
            name: "Alt",
            effects: [
              { effectId: "core.adjust", enabled: true, params: { exposure: 0.25, fade: 0.3 } },
            ],
          },
        ],
      }) ?? [];
    expect(p.effects[0]).toEqual({
      effectId: "core.grade",
      enabled: true,
      params: { exposure: 0.5, fade: 0.3, process: "v1" },
    });
  });
});
