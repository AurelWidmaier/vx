import type { Clip, MediaAsset } from "@vx/shared-types";
import { beforeEach, describe, expect, it } from "vitest";
import { useUi } from "../app/ui-store";
import { importMedia } from "./commands/media";
import { insertMediaClip } from "./commands/timeline";
import { createNewProject } from "./new-project";
import {
  addPointAtPlayhead,
  applySpeedPreset,
  canRemoveSpeedPoint,
  editCurvePoints,
  nudgeSelectedPoint,
  removeSpeedPoint,
  resetSpeedCurve,
  useSpeedEditor,
} from "./speed-actions";
import { addPoint, movePoint } from "./speed-curve";
import { selectRootSequence, useEditor } from "./store";
import { FLICKS_PER_SECOND as SEC } from "./time";
import { useTransport } from "./transport";

type MediaClip = Extract<Clip, { type: "media" }>;

const asset: MediaAsset = {
  id: "m",
  kind: "video",
  name: "m.mp4",
  path: "C:/m.mp4",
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
    audio: { sampleRate: 48000, channels: 2, codec: "aac" },
  },
} as MediaAsset;

const video = (): MediaClip =>
  selectRootSequence(useEditor.getState())
    .tracks.flatMap((t) => t.clips)
    .find((c): c is MediaClip => c.type === "media" && c.stream === "video") as MediaClip;
const points = () => {
  const m = video().timeMap;
  return m.kind === "curve" ? m.points : [];
};

describe("speed curve editing (commands + undo)", () => {
  beforeEach(() => {
    useEditor.getState().replaceProject(createNewProject("S"));
    const { dispatch } = useEditor.getState();
    dispatch(importMedia([asset]));
    const sid = useEditor.getState().project.rootSequenceId;
    dispatch(
      insertMediaClip({ sequenceId: sid, mediaId: "m", trackId: null, at: 0, magnetic: true }),
    );
    useEditor.getState().endGesture();
    useUi.getState().setSelectedClips([video().id]);
    useSpeedEditor.getState().selectPoint(null, null);
  });

  it("loading a preset is one undo step", () => {
    applySpeedPreset(video(), "wave");
    expect(video().timeMap).toMatchObject({ kind: "curve", basePresetId: "wave" });
    useEditor.getState().undo();
    expect(video().timeMap.kind).toBe("constant");
  });

  it("add + drag of a point is one undo step, the duration follows live", () => {
    applySpeedPreset(video(), "custom");
    useEditor.getState().endGesture();
    const before = points();
    const durationBefore = video().duration;
    const gesture = "drag:new";
    const added = addPoint(before, 0.4, "new");
    if (!added) throw new Error("Punkt erwartet");
    editCurvePoints(added, gesture);
    for (const v of [1.5, 2.5, 4]) editCurvePoints(movePoint(points(), "new", 0.4, v), gesture);
    useEditor.getState().endGesture();
    expect(points().find((p) => p.id === "new")?.speed).toBe(4);
    expect(video().duration).toBeLessThan(durationBefore); // schneller → kürzer
    useEditor.getState().undo();
    expect(points()).toEqual(before);
    expect(video().duration).toBe(durationBefore);
  });

  it("many edits never shrink the used source range", () => {
    applySpeedPreset(video(), "wave");
    const span = () => {
      const m = video().timeMap;
      return m.kind === "curve" ? m.sourceSpan : undefined;
    };
    const before = span();
    expect(before).toBe(10 * SEC);
    for (let i = 0; i < 50; i++) {
      const p = points()[2];
      editCurvePoints(movePoint(points(), p.id, p.x, 1 + (i % 7)), "drag:many");
    }
    useEditor.getState().endGesture();
    expect(span()).toBe(before);
    // Länge auf ganze Bilder, Quellende genau erreicht
    expect(video().duration % (SEC / 30)).toBe(0);
  });

  it("+ at the playhead, nudges, remove and reset", () => {
    applySpeedPreset(video(), "wave");
    useEditor.getState().endGesture();
    useTransport.getState().setPlayhead(Math.round(video().duration * 0.1));
    addPointAtPlayhead();
    const id = useSpeedEditor.getState().pointId;
    expect(id).not.toBeNull();
    expect(points()).toHaveLength(7);
    nudgeSelectedPoint(null, 1);
    nudgeSelectedPoint("right", 0);
    const moved = points().find((p) => p.id === id);
    expect(moved?.speed).toBeGreaterThan(1.9);
    expect(canRemoveSpeedPoint()).toBe(true);
    removeSpeedPoint();
    expect(points()).toHaveLength(6);
    // geändert gegenüber der Vorlage? Nein (Punkt wieder weg) – aber Werte prüfen wir über Zurücksetzen
    editCurvePoints(movePoint(points(), points()[2].id, points()[2].x, 9));
    resetSpeedCurve();
    expect(points()[2].speed).toBeCloseTo(4.1, 12);
  });
});
