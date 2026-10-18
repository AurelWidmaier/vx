import type { MediaAsset, ProjectFile } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import type { EditCommand } from "../command";
import { emptyHistory, execute, seal } from "../history";
import { createNewProject } from "../new-project";
import { FLICKS_PER_SECOND as SEC } from "../time";
import { importMedia } from "./media";
import { audioMuted, insertMediaClip } from "./timeline";
import { addEmptyTrack, deleteTrack, renameTrack, setTrackFlag } from "./tracks";

const asset = (id: string): MediaAsset => ({
  id,
  kind: "video",
  name: id,
  path: `C:/${id}`,
  fingerprint: { size: 1, mtime: "", partialHash: id },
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
    audio: { sampleRate: 48000, channels: 2, codec: "aac" },
  },
});

function run(p: ProjectFile, ...cmds: EditCommand[]): ProjectFile {
  let state = { project: p, history: emptyHistory() };
  for (const c of cmds) {
    const next = execute(state.project, state.history, c);
    if (!next) throw new Error(`${c.labelKey} hat nichts geändert`);
    state = next;
  }
  return state.project;
}

/** a auf der Hauptspur, b frei auf einer zweiten Videospur (Ton jeweils eingebettet). */
function setup() {
  let p = run(createNewProject("T"), importMedia([asset("a"), asset("b")]));
  const sid = p.rootSequenceId;
  p = run(
    p,
    insertMediaClip({ sequenceId: sid, mediaId: "a", trackId: null, at: 0, magnetic: true }),
  );
  p = run(
    p,
    insertMediaClip({ sequenceId: sid, mediaId: "b", trackId: null, at: SEC, magnetic: false }),
  );
  return { p, sid, seq: (q: ProjectFile) => q.sequences[sid] };
}

describe("track commands", () => {
  it("muting a video track mutes the audio embedded in its clips", () => {
    const { p, sid, seq } = setup();
    const main = seq(p).tracks[0];
    const q = run(p, setTrackFlag(sid, main.id, "muted", true));
    const audio = seq(q).tracks.filter((t) => t.kind === "audio");
    const muted = audio.flatMap((t) =>
      t.clips.map((c) => [c.type === "media" && c.mediaId, audioMuted(seq(q), t, c)]),
    );
    expect(muted).toEqual(
      expect.arrayContaining([
        ["a", true],
        ["b", false],
      ]),
    );
  });

  it("renames (typing = one undo step), adds and deletes tracks", () => {
    const { p, sid, seq } = setup();
    const id = seq(p).tracks[0].id;
    let state = { project: p, history: emptyHistory() };
    for (const name of ["H", "Ha", "Haupt"]) {
      const next = execute(state.project, state.history, renameTrack(sid, id, name));
      if (next) state = next;
    }
    state = { ...state, history: seal(state.history) };
    expect(state.history.past.length).toBe(1);
    expect(seq(state.project).tracks[0].name).toBe("Haupt");
    const before = seq(p).tracks.length;
    const added = run(p, addEmptyTrack(sid, "audio"));
    expect(seq(added).tracks.length).toBe(before + 1);
  });

  it("deleting a video track removes its clips and their embedded audio, never the main track", () => {
    const { p, sid, seq } = setup();
    const overlay = seq(p).tracks.filter((t) => t.kind === "video")[1];
    const q = run(p, deleteTrack(sid, overlay.id));
    const media = seq(q).tracks.flatMap((t) => t.clips.map((c) => c.type === "media" && c.mediaId));
    expect(media).toEqual(["a", "a"]);
    expect(execute(q, emptyHistory(), deleteTrack(sid, seq(q).tracks[0].id))).toBeNull();
  });

  it("deleting an audio track keeps embedded audio of videos elsewhere (moves it)", () => {
    const { p, sid, seq } = setup();
    const holder = seq(p).tracks.find(
      (t) => t.kind === "audio" && t.clips.some((c) => c.type === "media" && c.mediaId === "a"),
    );
    if (!holder) throw new Error("keine Audiospur");
    const q = run(p, deleteTrack(sid, holder.id));
    const a = seq(q)
      .tracks.flatMap((t) => t.clips)
      .filter((c) => c.type === "media" && c.mediaId === "a");
    expect(a.length).toBe(2); // Bild + eingebetteter Ton
  });
});
