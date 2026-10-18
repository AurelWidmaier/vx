import type { MediaAsset } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { emptyHistory, execute, undo } from "../history";
import { createNewProject } from "../new-project";
import { importMedia, removeMedia, usedMediaIds } from "./media";

const SEC = 705_600_000;

function asset(id: string): MediaAsset {
  return {
    id,
    kind: "video",
    name: `${id}.mp4`,
    path: `C:/Videos/${id}.mp4`,
    fingerprint: { size: 1, mtime: "2026-10-16T00:00:00Z", partialHash: "00" },
    info: { duration: 10 * SEC },
  };
}

describe("media commands", () => {
  it("imports several files as one undo step", () => {
    const project = createNewProject("T");
    const r = execute(project, emptyHistory(), importMedia([asset("m_a"), asset("m_b")]));
    expect(Object.keys(r?.project.media ?? {})).toEqual(["m_a", "m_b"]);
    expect(r?.history.past).toHaveLength(1);
    expect(r && undo(r.project, r.history)?.project.media).toEqual({});
  });

  it("removes only media that no clip uses", () => {
    const base = execute(
      createNewProject("T"),
      emptyHistory(),
      importMedia([asset("m_a"), asset("m_b")]),
    );
    if (!base) throw new Error("import failed");
    const project = structuredClone(base.project);
    project.sequences[project.rootSequenceId].tracks[0].clips.push({
      type: "media",
      id: "c_1",
      mediaId: "m_a",
      stream: "video",
      start: 0,
      duration: SEC,
      sourceIn: 0,
      enabled: true,
      timeMap: { kind: "constant", speed: 1 },
      effects: [],
      markers: [],
    });
    expect([...usedMediaIds(project)]).toEqual(["m_a"]);

    const r = execute(project, base.history, removeMedia(["m_a", "m_b"]));
    expect(Object.keys(r?.project.media ?? {})).toEqual(["m_a"]);
  });
});
