import type { MediaAsset } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { emptyHistory, execute } from "../history";
import { createNewProject } from "../new-project";
import { FLICKS_PER_SECOND as SEC } from "../time";
import { deleteClips, splitClips } from "./clips";
import { importMedia } from "./media";
import { insertMediaClip } from "./timeline";
import {
  DEFAULT_TRANSITION,
  applyTransitionToTrack,
  cuts,
  nearestCut,
  removeTransition,
  setTransition,
  updateTransition,
} from "./transitions";

const asset: MediaAsset = {
  id: "m",
  kind: "video",
  name: "m",
  path: "C:/m",
  fingerprint: { size: 1, mtime: "", partialHash: "m" },
  info: {
    duration: 4 * SEC,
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
  },
};

/** Drei Clips à 4 s hintereinander auf der Hauptspur. */
function setup() {
  let state = { project: createNewProject("T"), history: emptyHistory() };
  const run = (c: Parameters<typeof execute>[2]) => {
    const next = execute(state.project, state.history, c);
    if (next) state = next;
  };
  run(importMedia([asset]));
  const sid = state.project.rootSequenceId;
  for (let i = 0; i < 3; i++)
    run(
      insertMediaClip({
        sequenceId: sid,
        mediaId: "m",
        trackId: null,
        at: 12 * SEC,
        magnetic: true,
      }),
    );
  const seq = () => state.project.sequences[sid];
  const main = () => seq().tracks[0];
  return { run, sid, seq, main };
}

describe("transitions", () => {
  it("finds cuts and puts a transition on the nearest one", () => {
    const { run, sid, seq, main } = setup();
    expect(cuts(seq()).map((c) => c.at)).toEqual([4 * SEC, 8 * SEC]);
    const cut = nearestCut(seq(), 7 * SEC);
    if (!cut) throw new Error("kein Schnitt");
    run(setTransition(sid, cut.trackId, cut.from.id, cut.to.id, "gl.fade"));
    expect(main().transitions).toHaveLength(1);
    expect(main().transitions[0]).toMatchObject({
      fromClipId: cut.from.id,
      toClipId: cut.to.id,
      duration: DEFAULT_TRANSITION,
      alignment: "center",
    });
    // Erneut: ersetzt nur die Art
    run(setTransition(sid, cut.trackId, cut.from.id, cut.to.id, "gl.wipeLeft"));
    expect(main().transitions.map((t) => t.effect.effectId)).toEqual(["gl.wipeLeft"]);
  });

  it("applies one transition to all cuts and clamps durations", () => {
    const { run, sid, seq, main } = setup();
    const [first] = cuts(seq());
    run(setTransition(sid, first.trackId, first.from.id, first.to.id, "gl.fade"));
    const id = main().transitions[0].id;
    run(updateTransition(sid, id, { duration: 100 * SEC }));
    // höchstens so lang wie der kürzere Clip (4 s)
    expect(main().transitions[0].duration).toBe(4 * SEC);
    run(applyTransitionToTrack(sid, id));
    expect(main().transitions).toHaveLength(2);
    expect(new Set(main().transitions.map((t) => t.effect.id)).size).toBe(2);
    run(removeTransition(sid, id));
    expect(main().transitions).toHaveLength(1);
  });

  it("stays on the cut when a clip is split and disappears with the cut", () => {
    const { run, sid, seq, main } = setup();
    const [first] = cuts(seq());
    run(setTransition(sid, first.trackId, first.from.id, first.to.id, "gl.fade"));
    // Ersten Clip in der Mitte teilen: der Übergang gehört jetzt zur rechten Hälfte
    run(splitClips(sid, [first.from.id], 2 * SEC));
    const tr = main().transitions[0];
    const from = main().clips.find((c) => c.id === tr.fromClipId);
    expect(from && from.start + from.duration).toBe(4 * SEC);
    expect(tr.toClipId).toBe(first.to.id);
    // Kürzerer Clip begrenzt die Dauer
    expect(tr.duration).toBeLessThanOrEqual(2 * SEC);
    // Nach dem Löschen des kommenden Clips (Lücke, nicht magnetisch) gibt es den Schnitt nicht mehr
    run(deleteClips(sid, [first.to.id], false, false));
    expect(main().transitions).toHaveLength(0);
  });
});
