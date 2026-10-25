import type { Clip, ProjectFile } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { newEffectInstance } from "../../engine/effects";
import { emptyHistory, execute, undo } from "../history";
import { createNewProject } from "../new-project";
import {
  addGradeLayer,
  chainBefore,
  gradeLayers,
  isGraded,
  moveGradeLayer,
  removeGradeLayer,
} from "./grade";

function setup(): { p: ProjectFile; sid: string } {
  const p = createNewProject("T");
  const sid = p.rootSequenceId;
  p.sequences[sid].tracks[0].clips.push({
    type: "media",
    id: "c",
    start: 0,
    duration: 1000,
    enabled: true,
    effects: [newEffectInstance("core.transform"), newEffectInstance("core.curves")],
    markers: [],
    mediaId: "m",
    stream: "video",
    sourceIn: 0,
    timeMap: { kind: "constant", speed: 1 },
  } as Clip);
  return { p, sid };
}

const clipOf = (p: ProjectFile, sid: string) => p.sequences[sid].tracks[0].clips[0];

describe("grade layers", () => {
  it("are added behind the last layer, reordered and removed – each one undo step", () => {
    const { p, sid } = setup();
    let state = { project: p, history: emptyHistory() };
    const run = (cmd: Parameters<typeof execute>[2]) => {
      const next = execute(state.project, state.history, cmd);
      if (next) state = next;
    };
    run(addGradeLayer(sid, "c", "a"));
    run(addGradeLayer(sid, "c", "b"));
    const ids = () => clipOf(state.project, sid).effects.map((e) => e.id);
    // hinter der letzten Ebene, vor den Kurven bleibt egal (Kette sortiert nach Manifest-Ordnung)
    expect(gradeLayers(clipOf(state.project, sid)).map((e) => e.id)).toEqual(["a", "b"]);
    run(moveGradeLayer(sid, "c", "b", -1));
    expect(gradeLayers(clipOf(state.project, sid)).map((e) => e.id)).toEqual(["b", "a"]);
    run(removeGradeLayer(sid, "c", "b"));
    expect(ids()).not.toContain("b");
    const back = undo(state.project, state.history);
    expect(back && gradeLayers(clipOf(back.project, sid)).map((e) => e.id)).toEqual(["b", "a"]);
  });

  it("measure before the layer: earlier color effects and earlier layers come first", () => {
    const { p, sid } = setup();
    const clip = clipOf(p, sid);
    const a = newEffectInstance("core.grade");
    const b = newEffectInstance("core.grade");
    clip.effects.push(a, b);
    // Kurven (Ordnung 30) laufen nach der Grade-Ebene (10).
    expect(chainBefore(clip, a.id)).not.toContain(clip.effects[1].id);
    expect(chainBefore(clip, b.id)).toContain(a.id);
    // Ohne Ebene (wird erst angelegt): hinter allen bisherigen Ebenen.
    expect(chainBefore(clip, "")).toEqual(expect.arrayContaining([a.id, b.id]));
  });

  it("count as graded only with values off the defaults", () => {
    const { p, sid } = setup();
    const clip = clipOf(p, sid);
    const g = newEffectInstance("core.grade");
    clip.effects.push(g);
    expect(isGraded(clip)).toBe(false);
    g.params.saturation = { value: 0.2 };
    expect(isGraded(clip)).toBe(true);
    g.enabled = false;
    expect(isGraded(clip)).toBe(false);
  });
});
