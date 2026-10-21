import type { MediaAsset } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { emptyHistory, execute } from "../history";
import { createNewProject } from "../new-project";
import { FLICKS_PER_SECOND as SEC } from "../time";
import { addClipEffect, imageEffectsOf, removeClipEffect } from "./fx";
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

describe("image effects on clips", () => {
  it("adds own instances to video clips only and removes them again", () => {
    const { run, sid, seq } = setup();
    const video = seq().tracks[0].clips[0];
    run(addClipEffect(sid, [video.id], "fx.glitch"));
    run(addClipEffect(sid, [video.id], "fx.vhs"));
    const fx = imageEffectsOf(seq().tracks[0].clips[0]);
    expect(fx.map((e) => e.effectId)).toEqual(["fx.glitch", "fx.vhs"]);
    expect(fx[0].params.amount.value).toBe(0.6);
    run(removeClipEffect(sid, video.id, fx[0].id));
    expect(imageEffectsOf(seq().tracks[0].clips[0]).map((e) => e.effectId)).toEqual(["fx.vhs"]);
  });

  it("ignores audio clips", () => {
    const { run, sid, seq } = setup();
    const isAudio = (c: { type: string; stream?: string }) =>
      c.type === "media" && c.stream === "audio";
    const audio = () =>
      seq()
        .tracks.flatMap((t) => t.clips)
        .find(isAudio);
    const id = audio()?.id ?? "";
    expect(id).not.toBe("");
    run(addClipEffect(sid, [id], "fx.glitch"));
    expect(imageEffectsOf(audio() ?? seq().tracks[0].clips[0])).toEqual([]);
  });
});
