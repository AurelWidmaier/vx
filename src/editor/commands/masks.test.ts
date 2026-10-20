import type { MediaAsset } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { effectRef } from "../../engine/effects";
import { emptyHistory, execute } from "../history";
import { createNewProject } from "../new-project";
import { FLICKS_PER_SECOND as SEC } from "../time";
import {
  MAX_MASKS,
  addMask,
  clipMasks,
  layerAspect,
  maskShape,
  maskTarget,
  newMask,
  removeMask,
  setMaskShape,
  setMasksEnabled,
} from "./masks";
import { importMedia } from "./media";
import { setClipParams, toggleKeyframes } from "./params";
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
      rotation: 90,
      frameRate: { num: 30, den: 1 },
      vfr: false,
      codec: "hevc",
      bitDepth: 8,
      color: { primaries: "bt709", transfer: "bt709", matrix: "bt709", range: "limited" },
    },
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
  const clipId = state.project.sequences[sid].tracks[0].clips[0].id;
  const clip = () => {
    const found = state.project.sequences[sid].tracks
      .flatMap((t) => t.clips)
      .find((c) => c.id === clipId);
    if (!found) throw new Error("Clip fehlt");
    return found;
  };
  return { run, sid, clipId, clip, project: () => state.project };
}

describe("masks", () => {
  it("measures the layer in display orientation", () => {
    const { sid, clip, project } = setup();
    // Handyvideo 1920 × 1080 mit 90° → hochkant
    expect(layerAspect(project().sequences[sid], clip(), project().media)).toBeCloseTo(9 / 16);
  });

  it("starts circles square and keeps several masks in order", () => {
    const { run, sid, clipId, clip } = setup();
    const aspect = 9 / 16;
    const a = newMask("circle", aspect);
    const b = newMask("split", aspect);
    run(addMask(sid, clipId, a));
    run(addMask(sid, clipId, b));
    const masks = clipMasks(clip());
    expect(masks.map((m) => m.id)).toEqual([a.id, b.id]);
    // halbe kürzere Seite (Breite): 0,5 der Breite = 0,5 · 9/16 der Höhe
    const [w, h] = masks[0].params.size.value as number[];
    expect(w).toBeCloseTo(0.5);
    expect(h).toBeCloseTo(0.5 * aspect);
    expect(maskShape(masks[1])).toBe("split");
  });

  it("edits one mask by reference, also with keyframes", () => {
    const { run, sid, clipId, clip } = setup();
    const a = newMask("rect", 1);
    const b = newMask("rect", 1);
    run(addMask(sid, clipId, a));
    run(addMask(sid, clipId, b));
    run(setClipParams(sid, clipId, effectRef("core.mask", b.id), { feather: 0.4 }));
    run(toggleKeyframes(sid, clipId, effectRef("core.mask", b.id), { rotation: 0 }, 0));
    const [ma, mb] = clipMasks(clip());
    expect(ma.params.feather.value).toBe(0);
    expect(mb.params.feather.value).toBe(0.4);
    expect(mb.params.rotation.keyframes).toHaveLength(1);
    // Ein Bezug auf eine bestimmte Instanz legt nie eine neue an
    run(setClipParams(sid, clipId, effectRef("core.mask", "fehlt"), { feather: 1 }));
    expect(clipMasks(clip())).toHaveLength(2);
  });

  it("changes shape with its start size, removes and toggles", () => {
    const { run, sid, clipId, clip } = setup();
    const a = newMask("rect", 1);
    run(addMask(sid, clipId, a));
    run(setClipParams(sid, clipId, effectRef("core.mask", a.id), { position: [0.1, 0.2] }));
    run(setMaskShape(sid, clipId, a.id, "filmstrip", 1));
    const [m] = clipMasks(clip());
    expect(maskShape(m)).toBe("filmstrip");
    expect(m.params.size.value).toEqual([1, 0.3]);
    expect(m.params.position.value).toEqual([0.1, 0.2]);
    run(setMasksEnabled(sid, clipId, false));
    expect(clipMasks(clip())[0].enabled).toBe(false);
    run(removeMask(sid, clipId, a.id));
    expect(clipMasks(clip())).toHaveLength(0);
  });

  it("keeps clip masks and color masks apart", () => {
    const { run, sid, clipId, clip } = setup();
    const cut = newMask("rect", 1);
    const grade = newMask("circle", 1, "color");
    run(addMask(sid, clipId, cut));
    run(addMask(sid, clipId, grade));
    expect(clipMasks(clip(), "clip").map((m) => m.id)).toEqual([cut.id]);
    expect(clipMasks(clip(), "color").map((m) => m.id)).toEqual([grade.id]);
    expect(maskTarget(clipMasks(clip(), "color")[0])).toBe("color");
    run(setMasksEnabled(sid, clipId, false, "color"));
    expect(clipMasks(clip()).map((m) => m.enabled)).toEqual([true, false]);
  });

  it("allows at most MAX_MASKS masks", () => {
    const { run, sid, clipId, clip } = setup();
    for (let i = 0; i < MAX_MASKS + 2; i++) run(addMask(sid, clipId, newMask("rect", 1)));
    expect(clipMasks(clip())).toHaveLength(MAX_MASKS);
  });
});
