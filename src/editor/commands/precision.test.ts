/// <reference types="node" />
import { readFileSync } from "node:fs";
import type { MediaAsset, ProjectFile, Sequence } from "@vx/shared-types";
import { beforeAll, describe, expect, it } from "vitest";
import { initSync, validateProject } from "../../engine/core-wasm/vx_core_wasm";
import type { EditCommand } from "../command";
import { emptyHistory, execute } from "../history";
import { createNewProject } from "../new-project";
import { FLICKS_PER_SECOND as SEC } from "../time";
import {
  clampRoll,
  clampSlide,
  clampSlip,
  moveClips,
  neighborOf,
  rollEdit,
  slideClip,
  slipClip,
  trimClip,
} from "./clips";
import { importMedia } from "./media";
import { setSequenceSettings } from "./project";
import { insertAdjustmentClip, insertMediaClip, mainTrack } from "./timeline";

beforeAll(() => {
  const wasm = new URL("../../engine/core-wasm/vx_core_wasm_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(wasm) });
});

function asset(id: string, width = 1920, height = 1080, fps = 30): MediaAsset {
  return {
    id,
    kind: "video",
    name: id,
    path: `C:/${id}`,
    fingerprint: { size: 1, mtime: "", partialHash: id },
    info: {
      duration: 10 * SEC,
      video: {
        width,
        height,
        rotation: 0,
        frameRate: { num: fps, den: 1 },
        vfr: false,
        codec: "h264",
        bitDepth: 8,
        color: { primaries: "bt709", transfer: "bt709", matrix: "bt709", range: "limited" },
      },
      audio: { sampleRate: 48000, channels: 2, codec: "aac" },
    },
  };
}

/** Wie in der App; dazu gilt nach JEDEM Befehl: gültiges Projekt, nichts liegt übereinander. */
function run(p: ProjectFile, ...cmds: EditCommand[]): ProjectFile {
  let project = p;
  for (const c of cmds) {
    const next = execute(project, emptyHistory(), c);
    if (!next) throw new Error(`${c.labelKey} hat nichts geändert`);
    project = next.project;
    expect(validateProject(JSON.stringify(project))).toEqual([]);
    for (const t of seq(project).tracks) {
      const sorted = [...t.clips].sort((a, b) => a.start - b.start);
      sorted.slice(1).forEach((clip, i) => {
        expect(clip.start).toBeGreaterThanOrEqual(sorted[i].start + sorted[i].duration);
      });
    }
  }
  return project;
}

const seq = (p: ProjectFile): Sequence => p.sequences[p.rootSequenceId];
const clip = (p: ProjectFile, id: string) => {
  const c = seq(p)
    .tracks.flatMap((t) => t.clips)
    .find((x) => x.id === id);
  if (!c) throw new Error(id);
  return c;
};
const trackOf = (p: ProjectFile, id: string) =>
  seq(p).tracks.findIndex((t) => t.clips.some((c) => c.id === id));
const span = (p: ProjectFile, id: string) => {
  const c = clip(p, id);
  return [c.start / SEC, c.duration / SEC, c.type === "media" ? c.sourceIn / SEC : null];
};

/** a, b, c: je 4 s ab Quellsekunde 3, lückenlos auf der Hauptspur (IDs a, b, c). */
function setup() {
  let p = run(createNewProject("T"), importMedia([asset("ma"), asset("mb"), asset("mc")]));
  const sid = p.rootSequenceId;
  for (const id of ["a", "b", "c"]) {
    p = run(
      p,
      insertMediaClip({
        sequenceId: sid,
        mediaId: `m${id}`,
        trackId: null,
        at: Infinity,
        magnetic: true,
        ids: { video: id, audio: `${id}-ton` },
      }),
      trimClip({ sequenceId: sid, clipId: id, edge: "start", delta: 3 * SEC, magnetic: true }),
      trimClip({ sequenceId: sid, clipId: id, edge: "end", delta: -3 * SEC, magnetic: true }),
    );
  }
  return { p, sid };
}

describe("precision edits", () => {
  it("rolls a cut without changing the total length", () => {
    const { p, sid } = setup();
    expect(neighborOf(seq(p), "a", "end")?.id).toBe("b");
    const q = run(p, rollEdit({ sequenceId: sid, leftId: "a", delta: SEC, linked: true }));
    expect(span(q, "a")).toEqual([0, 5, 3]);
    expect(span(q, "b")).toEqual([5, 3, 4]);
    expect(span(q, "b-ton")).toEqual([5, 3, 4]);
    expect(span(q, "c")).toEqual([8, 4, 3]);
    // Begrenzt: rechts bleiben a nur 3 s Quelle, links b nur 3 s Quelle.
    expect(clampRoll(p, seq(p), "a", 9 * SEC, true) / SEC).toBe(3);
    expect(clampRoll(p, seq(p), "a", -9 * SEC, true) / SEC).toBe(-3);
  });

  it("slips the source inside a clip that stays in place", () => {
    const { p, sid } = setup();
    const q = run(p, slipClip({ sequenceId: sid, clipId: "b", delta: 2 * SEC, linked: true }));
    expect(span(q, "b")).toEqual([4, 4, 5]);
    expect(span(q, "b-ton")).toEqual([4, 4, 5]);
    expect(clampSlip(p, seq(p), "b", 9 * SEC, true) / SEC).toBe(3);
    expect(clampSlip(p, seq(p), "b", -9 * SEC, true) / SEC).toBe(-3);
  });

  it("slides a clip between its neighbours", () => {
    const { p, sid } = setup();
    const q = run(p, slideClip({ sequenceId: sid, clipId: "b", delta: -SEC, linked: true }));
    expect(span(q, "a")).toEqual([0, 3, 3]);
    expect(span(q, "b")).toEqual([3, 4, 3]);
    expect(span(q, "c")).toEqual([7, 5, 2]);
    expect(clampSlide(p, seq(p), "b", 9 * SEC, true) / SEC).toBe(3);
  });
});

describe("moving clips between tracks", () => {
  const move = (sid: string, clipIds: string[], extra: object): EditCommand =>
    moveClips({
      sequenceId: sid,
      clipIds,
      primaryId: clipIds[0],
      delta: 0,
      targetTrackId: null,
      magnetic: true,
      ...extra,
    });

  it("creates the new track exactly where it was dropped", () => {
    const { p, sid } = setup();
    const q = run(p, move(sid, ["b"], { newTrackAt: 1 }));
    expect(trackOf(q, "b")).toBe(1);
    const r = run(q, move(sid, ["c"], { newTrackAt: 1 }));
    expect([trackOf(r, "a"), trackOf(r, "c"), trackOf(r, "b")]).toEqual([0, 1, 2]);
    expect(
      seq(r)
        .tracks.map((t) => t.kind)
        .join(),
    ).toMatch(/^(video,)+(audio,?)+$/);
  });

  it("orders clips on the magnetic main track by the pointer position", () => {
    const { p, sid } = setup();
    const main = mainTrack(seq(p))?.id;
    const order = (q: ProjectFile) => seq(q).tracks[0].clips.map((c) => c.id);
    expect(order(run(p, move(sid, ["a"], { targetTrackId: main, insertAt: 7 * SEC })))).toEqual([
      "b",
      "a",
      "c",
    ]);
    expect(order(run(p, move(sid, ["c"], { targetTrackId: main, insertAt: 0 })))).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  it("keeps generator clips off the main track", () => {
    const { p, sid } = setup();
    const q = run(p, insertAdjustmentClip(sid, 0, 2 * SEC, "adj"));
    const id = "adj";
    const r = execute(
      q,
      emptyHistory(),
      move(sid, [id], { targetTrackId: mainTrack(seq(q))?.id, delta: SEC }),
    );
    expect(trackOf(r?.project ?? q, id)).toBeGreaterThan(0);
  });
});

describe("sequence settings", () => {
  it("takes size and frame rate from the first video, only when asked to", () => {
    const start = run(createNewProject("T"), importMedia([asset("hoch", 2160, 3840, 60)]));
    const insert = (matchFormat: boolean) =>
      insertMediaClip({
        sequenceId: start.rootSequenceId,
        mediaId: "hoch",
        trackId: null,
        at: 0,
        magnetic: true,
        matchFormat,
      });
    expect(seq(run(start, insert(true))).format).toMatchObject({
      width: 2160,
      height: 3840,
      frameRate: { num: 60, den: 1 },
    });
    expect(seq(run(start, insert(false))).format).toMatchObject({ width: 1920, height: 1080 });
  });

  it("changes size and rate in one step", () => {
    const { p, sid } = setup();
    const q = run(
      p,
      setSequenceSettings(sid, { width: 3840, height: 2160, frameRate: { num: 25, den: 1 } }),
    );
    expect(seq(q).format).toMatchObject({ width: 3840, height: 2160 });
    expect(seq(q).format.frameRate).toEqual({ num: 25, den: 1 });
  });
});
