import { describe, expect, it } from "vitest";
import { emptyHistory, execute } from "../history";
import { createNewProject } from "../new-project";
import { FLICKS_PER_SECOND as SEC } from "../time";
import { insertSubtitles, subtitleCues, SUBTITLE_POSITION } from "./subtitles";

function setup() {
  let state = { project: createNewProject("T"), history: emptyHistory() };
  const run = (c: Parameters<typeof execute>[2]) => {
    const next = execute(state.project, state.history, c);
    if (next) state = next;
  };
  const sid = state.project.rootSequenceId;
  const seq = () => state.project.sequences[sid];
  return { run, sid, seq };
}

describe("subtitles", () => {
  it("creates one track of text clips on whole frames, trimming overlaps", () => {
    const { run, sid, seq } = setup();
    run(
      insertSubtitles(
        sid,
        [
          { start: 1.01, end: 3, text: "Hallo" },
          { start: 2.5, end: 4, text: "Welt" },
        ],
        { size: 46 },
        "Untertitel",
      ),
    );
    const track = seq().tracks.find((t) => t.name === "Untertitel");
    expect(track?.clips).toHaveLength(2);
    const [a, b] = track?.clips ?? [];
    const frame = SEC / 30;
    expect(a.start % frame).toBe(0);
    expect(a.start + a.duration).toBe(b.start); // gekürzt bis zum Nächsten
    const transform = a.effects.find((e) => e.effectId === "core.transform");
    expect(transform?.params.position.value).toEqual([
      0,
      Math.round(seq().format.height * SUBTITLE_POSITION),
    ]);
    expect(a.type === "generator" && a.params.text.value).toBe("Hallo");
    expect(a.type === "generator" && a.params.size.value).toBe(46);
  });

  it("reuses a free subtitle track", () => {
    const { run, sid, seq } = setup();
    run(insertSubtitles(sid, [{ start: 1, end: 2, text: "A" }], {}, "Untertitel"));
    run(insertSubtitles(sid, [{ start: 5, end: 6, text: "B" }], {}, "Untertitel"));
    run(insertSubtitles(sid, [{ start: 1.5, end: 3, text: "C" }], {}, "Untertitel"));
    const tracks = seq().tracks.filter((t) => t.name === "Untertitel");
    expect(tracks.map((t) => t.clips.length)).toEqual([2, 1]);
  });

  it("exports the text clips as cues", () => {
    const { run, sid, seq } = setup();
    run(insertSubtitles(sid, [{ start: 1, end: 2, text: "Eins" }], {}, "Untertitel"));
    expect(subtitleCues(seq())).toEqual([{ start: 1, end: 2, text: "Eins" }]);
  });
});
