import type { MediaAsset, ProjectFile } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { emptyHistory, execute, seal, undo } from "../history";
import { createNewProject } from "../new-project";
import { FLICKS_PER_SECOND as SEC } from "../time";
import { importMedia } from "./media";
import { setClipParams, setEffectEnabled } from "./params";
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

  it("leaves animated parameters alone (keyframes are M4)", () => {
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
});
