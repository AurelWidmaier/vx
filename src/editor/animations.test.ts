import type { Clip } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import {
  ANIMATION_PRESETS,
  animationLabel,
  animationPreset,
  animationPresets,
  previewKeyframes,
} from "./animations";
import { clipAnimation, setAnimation } from "./commands/animation";
import { emptyHistory, execute } from "./history";
import { createNewProject } from "./new-project";

describe("animation presets", () => {
  it("are split into in, out and combo", () => {
    expect(animationPresets("in").length).toBeGreaterThan(30);
    expect(animationPresets("out").length).toBeGreaterThan(30);
    expect(animationPresets("combo").map((p) => p.id)).toContain("pulse");
    expect(new Set(ANIMATION_PRESETS.map((p) => p.id)).size).toBe(ANIMATION_PRESETS.length);
  });

  it("get readable names in both languages", () => {
    expect(animationLabel("fadeInLeft", "de")).toBe("Einblenden von links");
    expect(animationLabel("fadeOutDownBig", "de")).toBe("Ausblenden nach unten (weit)");
    expect(animationLabel("slideInDown", "en")).toBe("Slide in from top");
    expect(animationLabel("rotateInDownLeft", "de")).toBe("Hineindrehen (unten links)");
    expect(animationLabel("heartBeat", "en")).toBe("Heartbeat");
    // jede Vorlage hat einen Namen (nicht die rohe Kennung)
    for (const p of ANIMATION_PRESETS) expect(animationLabel(p.id, "de")).not.toBe(p.id);
  });

  it("builds preview keyframes from the same data", () => {
    const preset = animationPreset("fadeInLeft");
    if (!preset) throw new Error("fehlt");
    const frames = previewKeyframes(preset, 60);
    expect(frames[0]).toMatchObject({ offset: 0, opacity: 0 });
    expect(String(frames[0].transform)).toContain("translate(-100%, 0%)");
  });
});

describe("setAnimation", () => {
  it("keeps combo and in/out exclusive", () => {
    const p = createNewProject("T");
    const sid = p.rootSequenceId;
    p.sequences[sid].tracks[0].clips.push({
      type: "media",
      id: "c",
      start: 0,
      duration: 1000,
      enabled: true,
      effects: [],
      markers: [],
      mediaId: "m",
      stream: "video",
      sourceIn: 0,
      timeMap: { kind: "constant", speed: 1 },
    } as Clip);
    let state = { project: p, history: emptyHistory() };
    const run = (c: Parameters<typeof execute>[2]) => {
      const next = execute(state.project, state.history, c);
      if (next) state = next;
    };
    const clip = () => state.project.sequences[sid].tracks[0].clips[0];
    run(setAnimation(sid, ["c"], "in", "fadeIn"));
    run(setAnimation(sid, ["c"], "out", "zoomOut"));
    expect([clipAnimation(clip(), "in"), clipAnimation(clip(), "out")]).toEqual([
      "fadeIn",
      "zoomOut",
    ]);
    run(setAnimation(sid, ["c"], "combo", "pulse"));
    expect([clipAnimation(clip(), "in"), clipAnimation(clip(), "combo")]).toEqual(["", "pulse"]);
    run(setAnimation(sid, ["c"], "in", "fadeIn"));
    expect(clipAnimation(clip(), "combo")).toBe("");
  });
});
