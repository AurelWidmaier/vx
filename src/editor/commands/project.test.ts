import type { ProjectFile, Sequence } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import type { EditCommand } from "../command";
import { emptyHistory, execute, undo } from "../history";
import { createNewProject } from "../new-project";
import { FLICKS_PER_SECOND as SEC, frameToFlicks } from "../time";
import { importMedia } from "./media";
import { setSequenceFrameRate } from "./project";
import { insertMediaClip } from "./timeline";

const seq = (p: ProjectFile): Sequence => p.sequences[p.rootSequenceId];

function project(): ProjectFile {
  let p = createNewProject("T");
  const media = (id: string, seconds: number) => ({
    id,
    kind: "video" as const,
    name: id,
    path: `C:/${id}`,
    fingerprint: { size: 1, mtime: "", partialHash: id },
    info: { duration: seconds * SEC, audio: { sampleRate: 48000, channels: 2, codec: "aac" } },
  });
  const run = (c: EditCommand) => {
    const r = execute(p, emptyHistory(), c);
    if (r) p = r.project;
  };
  // Tonclips (ohne Video) mit „krummen“ Längen auf einer Spur, direkt hintereinander.
  run(importMedia([media("a", 1.01), media("b", 2.005)]));
  for (const id of ["a", "b"])
    run(
      insertMediaClip({
        sequenceId: p.rootSequenceId,
        mediaId: id,
        trackId: null,
        at: Infinity,
        magnetic: true,
      }),
    );
  return p;
}

describe("setSequenceFrameRate", () => {
  it("snaps cuts to the new grid, keeps clips adjacent and within the source", () => {
    const p0 = project();
    const r = execute(
      p0,
      emptyHistory(),
      setSequenceFrameRate(p0.rootSequenceId, { num: 25, den: 1 }),
    );
    if (!r) throw new Error("Befehl hat nichts geändert");
    const s = seq(r.project);
    expect(s.format.frameRate).toEqual({ num: 25, den: 1 });
    const frame = frameToFlicks(1, { num: 25, den: 1 });
    const clips = s.tracks.flatMap((t) => t.clips).sort((x, y) => x.start - y.start);
    expect(clips.length).toBeGreaterThan(0);
    for (const c of clips) {
      expect(c.start % frame).toBe(0);
      expect(c.duration % frame).toBe(0);
      // Nie länger als die Quelle.
      const asset = r.project.media[c.type === "media" ? c.mediaId : ""];
      expect(c.duration).toBeLessThanOrEqual(asset.info.duration);
    }
    // Hintereinanderliegende Clips derselben Spur bleiben lückenlos.
    for (const t of s.tracks) {
      for (let i = 1; i < t.clips.length; i++) {
        expect(t.clips[i].start).toBe(t.clips[i - 1].start + t.clips[i - 1].duration);
      }
    }
    // Rückgängig stellt die alte Rate und die alten Längen exakt wieder her.
    const back = undo(r.project, r.history);
    expect(back?.project).toEqual(p0);
  });

  it("does nothing for the same rate", () => {
    const p = project();
    const r = execute(
      p,
      emptyHistory(),
      setSequenceFrameRate(p.rootSequenceId, { num: 30, den: 1 }),
    );
    expect(r).toBeNull();
  });
});
