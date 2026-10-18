import type { MediaAsset, ProjectFile } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import type { EditCommand } from "../command";
import { emptyHistory, execute, seal } from "../history";
import { createNewProject } from "../new-project";
import { FLICKS_PER_SECOND as SEC } from "../time";
import { splitClips, trimClip } from "./clips";
import {
  adjacentMarker,
  allMarkerTimes,
  deleteMarkers,
  listMarkers,
  nextMarkerColor,
  toggleClipMarkers,
  toggleSequenceMarker,
  updateMarker,
  visibleClipMarkers,
} from "./markers";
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
  },
};

function run(p: ProjectFile, ...cmds: EditCommand[]): ProjectFile {
  let state = { project: p, history: emptyHistory() };
  for (const c of cmds) {
    const next = execute(state.project, state.history, c);
    if (!next) throw new Error(`${c.labelKey} hat nichts geändert`);
    state = next;
  }
  return state.project;
}

function setup() {
  let p = run(createNewProject("T"), importMedia([asset]));
  const sid = p.rootSequenceId;
  p = run(
    p,
    insertMediaClip({ sequenceId: sid, mediaId: "m", trackId: null, at: 0, magnetic: true }),
  );
  const seq = () => p.sequences[sid];
  return {
    get p() {
      return p;
    },
    set p(v) {
      p = v;
    },
    sid,
    seq,
    clipId: seq().tracks[0].clips[0].id,
  };
}

describe("markers", () => {
  it("M toggles a sequence marker at the playhead, sorted by time", () => {
    const s = setup();
    s.p = run(
      s.p,
      toggleSequenceMarker(s.sid, 3 * SEC, "red"),
      toggleSequenceMarker(s.sid, SEC, "blue"),
    );
    expect(s.seq().markers.map((m) => [m.t / SEC, m.color])).toEqual([
      [1, "blue"],
      [3, "red"],
    ]);
    s.p = run(s.p, toggleSequenceMarker(s.sid, 3 * SEC, "green"));
    expect(s.seq().markers.map((m) => m.t / SEC)).toEqual([1]);
  });

  it("clip markers stay on the same picture when the clip is trimmed and moved", () => {
    const s = setup();
    s.p = run(s.p, toggleClipMarkers(s.sid, [s.clipId], 4 * SEC, "orange"));
    // Anfang um 1 s wegtrimmen: magnetisch rückt der Clip an 0, der Marker sitzt dann bei 3 s.
    s.p = run(
      s.p,
      trimClip({ sequenceId: s.sid, clipId: s.clipId, edge: "start", delta: SEC, magnetic: true }),
    );
    const clip = s.seq().tracks[0].clips[0];
    expect(clip.markers[0].t).toBe(4 * SEC); // Quellzeit unverändert
    expect(visibleClipMarkers(clip).map((v) => v.at)).toEqual([3 * SEC]);
  });

  it("splitting hands clip markers to the half that shows them (no duplicate ids)", () => {
    const s = setup();
    s.p = run(
      s.p,
      toggleClipMarkers(s.sid, [s.clipId], 2 * SEC, "red"),
      toggleClipMarkers(s.sid, [s.clipId], 7 * SEC, "red"),
      splitClips(s.sid, [s.clipId], 5 * SEC),
    );
    const [left, right] = s.seq().tracks[0].clips;
    expect(left.markers.map((m) => m.t / SEC)).toEqual([2]);
    expect(right.markers.map((m) => m.t / SEC)).toEqual([7]);
    expect(visibleClipMarkers(right).map((v) => v.at / SEC)).toEqual([7]);
  });

  it("navigates over sequence and clip markers", () => {
    const s = setup();
    s.p = run(
      s.p,
      toggleSequenceMarker(s.sid, 6 * SEC, "red"),
      toggleClipMarkers(s.sid, [s.clipId], 2 * SEC, "red"),
    );
    expect(allMarkerTimes(s.seq()).map((t) => t / SEC)).toEqual([2, 6]);
    expect(adjacentMarker(s.seq(), 0, 1)).toBe(2 * SEC);
    expect(adjacentMarker(s.seq(), 2 * SEC, 1)).toBe(6 * SEC);
    expect(adjacentMarker(s.seq(), 6 * SEC, -1)).toBe(2 * SEC);
    expect(adjacentMarker(s.seq(), 6 * SEC, 1)).toBeNull();
  });

  it("cycles through the eight colours", () => {
    expect(nextMarkerColor("red")).toBe("orange");
    expect(nextMarkerColor("pink")).toBe("red");
  });

  it("lists, edits (typing = one undo step) and deletes sequence and clip markers", () => {
    const s = setup();
    s.p = run(
      s.p,
      toggleSequenceMarker(s.sid, 6 * SEC, "red"),
      toggleClipMarkers(s.sid, [s.clipId], 2 * SEC, "blue"),
    );
    const items = listMarkers(s.seq());
    expect(items.map((i) => [i.at / SEC, i.ref.clipId === null])).toEqual([
      [2, false],
      [6, true],
    ]);
    let state = { project: s.p, history: emptyHistory() };
    for (const label of ["L", "La", "Lac"]) {
      const next = execute(
        state.project,
        state.history,
        updateMarker(s.sid, items[0].ref, { label }, "label"),
      );
      if (next) state = next;
    }
    state = { ...state, history: seal(state.history) };
    expect(state.history.past.length).toBe(1);
    s.p = run(state.project, updateMarker(s.sid, items[1].ref, { color: "green", note: "Hook" }));
    expect(
      listMarkers(s.seq()).map((i) => [i.marker.label, i.marker.color, i.marker.note]),
    ).toEqual([
      ["Lac", "blue", ""],
      ["", "green", "Hook"],
    ]);
    s.p = run(
      s.p,
      deleteMarkers(
        s.sid,
        items.map((i) => i.ref),
      ),
    );
    expect(listMarkers(s.seq())).toEqual([]);
  });
});
