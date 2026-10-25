import type { MediaAsset, ProjectFile } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { emptyHistory, execute, seal, undo } from "../history";
import { createNewProject } from "../new-project";
import { FLICKS_PER_SECOND as SEC } from "../time";
import { importMedia } from "./media";
import {
  gsapEasing,
  addClipKeyframes,
  clipEasingAt,
  clipKeyframeTimes,
  deleteClipKeyframes,
  easingOf,
  moveClipKeyframes,
  setClipKeyframeEasing,
  keyframeTimes,
  setClipParams,
  setClipsLut,
  setEffectEnabled,
  setKeyframeEasing,
  toggleKeyframes,
} from "./params";
import { insertMediaClip } from "./timeline";

const asset: MediaAsset = {
  id: "m",
  kind: "video",
  name: "m",
  path: "C:/m",
  fingerprint: { size: 1, mtime: "", partialHash: "m" },
  info: {
    duration: 5 * SEC,
    video: {
      width: 1920,
      height: 1080,
      rotation: 0,
      frameRate: { num: 30, den: 1 },
      vfr: false,
      codec: "h264",
      bitDepth: 8,
      color: { primaries: "bt709", transfer: "bt709", matrix: "bt709", range: "limited" },
    },
    audio: { sampleRate: 48000, channels: 2, codec: "aac" },
  },
};

function setup() {
  let state = { project: createNewProject("T"), history: emptyHistory() };
  const run = (c: Parameters<typeof execute>[2]) => {
    const next = execute(state.project, state.history, c);
    if (next) state = next;
    return next;
  };
  run(importMedia([asset]));
  const sid = state.project.rootSequenceId;
  run(insertMediaClip({ sequenceId: sid, mediaId: "m", trackId: null, at: 0, magnetic: true }));
  const clip = state.project.sequences[sid].tracks[0].clips[0];
  return {
    get: () => state,
    run,
    sid,
    clipId: clip.id,
    setHistory: (h: typeof state.history) => (state = { ...state, history: h }),
  };
}

const transform = (p: ProjectFile, clipId: string) =>
  p.sequences[p.rootSequenceId].tracks
    .flatMap((t) => t.clips)
    .find((c) => c.id === clipId)
    ?.effects.find((e) => e.effectId === "core.transform");

describe("clip parameter commands", () => {
  it("sets static values; one drag gesture is one undo step", () => {
    const s = setup();
    const before = s.get().project;
    const steps = s.get().history.past.length;
    for (const v of [1.1, 1.2, 1.5])
      s.run(setClipParams(s.sid, s.clipId, "core.transform", { scale: v }, "scale"));
    s.setHistory(seal(s.get().history));
    expect(transform(s.get().project, s.clipId)?.params.scale.value).toBe(1.5);
    expect(s.get().history.past.length).toBe(steps + 1);
    const back = undo(s.get().project, s.get().history);
    expect(back?.project).toEqual(before);
  });

  it("sets several values at once (reset) and ignores unchanged ones", () => {
    const s = setup();
    s.run(setClipParams(s.sid, s.clipId, "core.transform", { position: [10, -20], rotation: 45 }));
    const tf = transform(s.get().project, s.clipId);
    expect(tf?.params.position.value).toEqual([10, -20]);
    expect(tf?.params.rotation.value).toBe(45);
    // Unveränderter Wert → kein Befehl
    expect(s.run(setClipParams(s.sid, s.clipId, "core.transform", { rotation: 45 }))).toBeNull();
  });

  it("leaves animated parameters alone when no keyframe time is given", () => {
    const s = setup();
    const p = structuredClone(s.get().project);
    const tf = transform(p, s.clipId);
    if (!tf) throw new Error("kein Transform");
    tf.params.scale = { value: 1, keyframes: [{ t: 0, v: 1, interp: "linear" }] } as never;
    const next = execute(
      p,
      emptyHistory(),
      setClipParams(p.rootSequenceId, s.clipId, "core.transform", { scale: 2 }),
    );
    expect(next).toBeNull();
  });

  it("toggles an effect on and off", () => {
    const s = setup();
    s.run(setEffectEnabled(s.sid, s.clipId, "core.opacity", false));
    const opacity = s
      .get()
      .project.sequences[s.sid].tracks[0].clips[0].effects.find(
        (e) => e.effectId === "core.opacity",
      );
    expect(opacity?.enabled).toBe(false);
  });

  it("diamond adds keyframes with the current values, removes them, the last one becomes the value", () => {
    const s = setup();
    const at1 = 30_000_000;
    const at2 = 60_000_000;
    s.run(toggleKeyframes(s.sid, s.clipId, "core.transform", { scale: 1, rotation: 0 }, at1));
    s.run(toggleKeyframes(s.sid, s.clipId, "core.transform", { scale: 1, rotation: 0 }, at2));
    let tf = transform(s.get().project, s.clipId);
    expect(keyframeTimes(tf, ["scale", "rotation"])).toEqual([at1, at2]);
    // Wert bei at2 ändern → Keyframe dort (ein Ziehen = ein Schritt)
    const steps = s.get().history.past.length;
    for (const v of [1.2, 1.5]) {
      s.run(setClipParams(s.sid, s.clipId, "core.transform", { scale: v }, "scale", at2));
    }
    s.setHistory(seal(s.get().history));
    expect(s.get().history.past.length).toBe(steps + 1);
    tf = transform(s.get().project, s.clipId);
    expect(tf?.params.scale.keyframes?.map((k) => k.v)).toEqual([1, 1.5]);
    // Raute bei at1 → entfernt; dann bei at2 → letzter weg, Wert bleibt 1.5
    s.run(toggleKeyframes(s.sid, s.clipId, "core.transform", { scale: 1, rotation: 0 }, at1));
    s.run(toggleKeyframes(s.sid, s.clipId, "core.transform", { scale: 1.5, rotation: 0 }, at2));
    tf = transform(s.get().project, s.clipId);
    expect(tf?.params.scale).toEqual({ value: 1.5 });
    expect(tf?.params.rotation).toEqual({ value: 0 });
  });

  it("sets easing presets per keyframe", () => {
    const s = setup();
    const at = 30_000_000;
    s.run(toggleKeyframes(s.sid, s.clipId, "core.opacity", { opacity: 1 }, at));
    for (const preset of ["easeIn", "easeOut", "easeInOut", "hold", "linear"] as const) {
      s.run(setKeyframeEasing(s.sid, s.clipId, "core.opacity", ["opacity"], at, preset));
      const k = s
        .get()
        .project.sequences[s.sid].tracks[0].clips[0].effects.find(
          (e) => e.effectId === "core.opacity",
        )?.params.opacity.keyframes?.[0];
      expect(k && easingOf(k)).toBe(preset);
    }
  });

  it("adds, moves (one drag = one step), eases and deletes keyframes clip-wide incl. embedded audio", () => {
    const s = setup();
    const at = 30_000_000;
    s.run(
      addClipKeyframes(s.sid, [
        {
          clipId: s.clipId,
          at,
          values: { "core.transform": { scale: 1.2 }, "core.opacity": { opacity: 0.5 } },
        },
      ]),
    );
    // eingebetteter Ton bekommt einen Lautstärke-Keyframe zur selben Zeit
    const seq = () => s.get().project.sequences[s.sid];
    const audio = seq().tracks.find((t) => t.kind === "audio")?.clips[0];
    if (!audio) throw new Error("kein Ton");
    s.run(
      addClipKeyframes(s.sid, [
        { clipId: audio.id, at, values: { "core.volume": { gainDb: -3 } } },
      ]),
    );
    const video = () => seq().tracks[0].clips[0];
    const audioNow = () => {
      const a = seq().tracks.find((t) => t.kind === "audio")?.clips[0];
      if (!a) throw new Error("kein Ton");
      return a;
    };
    expect(clipKeyframeTimes(video(), [audioNow()])).toEqual([at]);

    const steps = s.get().history.past.length;
    for (const to of [40_000_000, 50_000_000]) {
      const from = to === 40_000_000 ? at : 40_000_000;
      s.run(moveClipKeyframes(s.sid, s.clipId, from, to, "drag"));
    }
    s.setHistory(seal(s.get().history));
    expect(s.get().history.past.length).toBe(steps + 1);
    expect(clipKeyframeTimes(video())).toEqual([50_000_000]);
    expect(clipKeyframeTimes(audioNow())).toEqual([50_000_000]); // Ton wandert mit

    s.run(setClipKeyframeEasing(s.sid, s.clipId, 50_000_000, "easeOut"));
    expect(clipEasingAt(seq(), s.clipId, 50_000_000)).toBe("easeOut");

    s.run(deleteClipKeyframes(s.sid, s.clipId, 50_000_000));
    expect(clipKeyframeTimes(video(), [audioNow()])).toEqual([]);
    expect(transform(s.get().project, s.clipId)?.params.scale).toEqual({ value: 1.2 });
  });
});

describe("video effects (Anpassen)", () => {
  const adjust = (p: ProjectFile, clipId: string) =>
    p.sequences[p.rootSequenceId].tracks
      .flatMap((t) => t.clips)
      .find((c) => c.id === clipId)
      ?.effects.find((e) => e.effectId === "core.adjust");

  it("the first change adds the effect with defaults; undo removes it again", () => {
    const s = setup();
    expect(adjust(s.get().project, s.clipId)).toBeUndefined();
    s.run(setClipParams(s.sid, s.clipId, "core.adjust", { exposure: 0.25 }));
    const fx = adjust(s.get().project, s.clipId);
    expect(fx?.params.exposure.value).toBe(0.25);
    expect(fx?.params.contrast.value).toBe(0);
    const back = undo(s.get().project, s.get().history);
    expect(back && adjust(back.project, s.clipId)).toBeUndefined();
  });

  it("base effects are never added implicitly", () => {
    const s = setup();
    expect(s.run(setClipParams(s.sid, s.clipId, "core.volume", { gainDb: -3 }))).toBeNull();
  });
});

describe("setClipsLut (Filter)", () => {
  it("adds and enables the LUT effect, keeps the intensity, one undo step", () => {
    const s = setup();
    const lut = (p: ProjectFile) =>
      p.sequences[p.rootSequenceId].tracks
        .flatMap((t) => t.clips)
        .find((c) => c.id === s.clipId)
        ?.effects.find((e) => e.effectId === "core.lut");
    s.run(setClipParams(s.sid, s.clipId, "core.lut", { intensity: 0.4 }));
    s.run(setEffectEnabled(s.sid, s.clipId, "core.lut", false));
    s.run(setClipsLut(s.sid, [s.clipId], "abc123"));
    const fx = lut(s.get().project);
    expect(fx?.enabled).toBe(true);
    expect(fx?.params.lut.value).toBe("abc123");
    expect(fx?.params.intensity.value).toBe(0.4);
    const back = undo(s.get().project, s.get().history);
    expect(back && lut(back.project)?.enabled).toBe(false);
  });
});

describe("gsapEasing", () => {
  it("maps GSAP names onto keyframe curves", () => {
    expect(gsapEasing("power3.out")).toEqual([0.25, 1, 0.5, 1]);
    expect(gsapEasing("power2")).toEqual([0.33, 1, 0.68, 1]);
    expect(gsapEasing("Expo.inOut")).toEqual([0.87, 0, 0.13, 1]);
    expect(gsapEasing("none")).toBe("linear");
    expect(gsapEasing("back.out")).toEqual([0.34, 1.56, 0.64, 1]);
    // Doppeltes Überschwingen → doppelter Ausschlag über 1
    const back = gsapEasing("back.out(3.40316)") as number[];
    expect(back[1]).toBeCloseTo(2.12);
    expect(gsapEasing("elastic.out(1, 0.3)")).toBeNull();
    expect(gsapEasing("power3.sideways")).toBeNull();
    expect(gsapEasing("power3.INOUT")).toBeNull();
  });
});
