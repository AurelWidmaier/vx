import { describe, expect, it } from "vitest";
import { emptyHistory, execute, undo } from "../history";
import { createNewProject } from "../new-project";
import { setCover } from "./cover";
import { usedMediaIds } from "./media";

describe("cover", () => {
  it("sets and removes the cover in undoable steps", () => {
    const p = createNewProject("T");
    const sid = p.rootSequenceId;
    let s = execute(p, emptyHistory(), setCover(sid, { kind: "frame", t: 1234 }));
    if (!s) throw new Error("keine Änderung");
    expect(s.project.sequences[sid].cover).toEqual({ kind: "frame", t: 1234 });
    const removed = execute(s.project, s.history, setCover(sid, null));
    if (!removed) throw new Error("keine Änderung");
    expect(removed.project.sequences[sid].cover).toBeUndefined();
    s = undo(removed.project, removed.history) ?? s;
    expect(s.project.sequences[sid].cover?.kind).toBe("frame");
  });

  it("keeps a cover image in use", () => {
    const p = createNewProject("T");
    p.sequences[p.rootSequenceId].cover = { kind: "image", mediaId: "m_cover" };
    expect(usedMediaIds(p).has("m_cover")).toBe(true);
  });
});
