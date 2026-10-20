import type { MediaAsset } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { emptyHistory, execute, undo } from "../history";
import { createNewProject } from "../new-project";
import { FLICKS_PER_SECOND as SEC } from "../time";
import {
  applyLoudness,
  disableLoudness,
  isNormalized,
  loudnessClips,
  measuredRange,
  setLoudnessTarget,
} from "./loudness";
import { importMedia } from "./media";
import { insertMediaClip } from "./timeline";

const asset: MediaAsset = {
  id: "m",
  kind: "video",
  name: "m",
  path: "C:/m",
  fingerprint: { size: 1, mtime: "", partialHash: "m" },
  info: {
    duration: 10 * SEC,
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
  };
  run(importMedia([asset]));
  const sid = state.project.rootSequenceId;
  run(insertMediaClip({ sequenceId: sid, mediaId: "m", trackId: null, at: 0, magnetic: true }));
  const seq = () => state.project.sequences[sid];
  return { run, sid, seq, get: () => state };
}

describe("loudness", () => {
  it("acts on the audio of a selected video clip", () => {
    const { seq } = setup();
    const video = seq().tracks[0].clips[0];
    const clips = loudnessClips(seq(), [video.id]);
    expect(clips).toHaveLength(1);
    expect(clips[0].stream).toBe("audio");
    expect(measuredRange(clips[0])).toEqual({ start: 0, duration: 10 });
  });

  it("stores measurements in one undo step and keeps them when switched off", () => {
    const { run, sid, seq, get } = setup();
    const [audio] = loudnessClips(seq(), [seq().tracks[0].clips[0].id]);
    const before = get().project;
    run(applyLoudness(sid, [{ clipId: audio.id, lufs: -21.34, peak: -6.06 }]));
    const clip = () => loudnessClips(seq(), [audio.id])[0];
    const vol = () => clip().effects.find((e) => e.effectId === "core.volume");
    expect(isNormalized(clip())).toBe(true);
    expect(vol()?.params.measuredLufs.value).toBe(-21.3);
    expect(vol()?.params.measuredPeak.value).toBe(-6.1);
    run(setLoudnessTarget(sid, [audio.id], -23));
    expect(vol()?.params.targetLufs.value).toBe(-23);
    run(disableLoudness(sid, [audio.id]));
    expect(isNormalized(clip())).toBe(false);
    expect(vol()?.params.measuredLufs.value).toBe(-21.3);
    // drei Schritte zurück = Ausgangslage
    let s = get();
    for (let i = 0; i < 3; i++) {
      const prev = undo(s.project, s.history);
      if (prev) s = prev;
    }
    expect(s.project).toEqual(before);
  });
});
