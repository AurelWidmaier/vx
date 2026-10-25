import type { MediaAsset } from "@vx/shared-types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUi } from "../app/ui-store";
import { importMedia } from "../editor/commands/media";
import { createNewProject } from "../editor/new-project";
import { selectRootSequence, useEditor } from "../editor/store";
import { FLICKS_PER_SECOND as SEC } from "../editor/time";
import { runTool } from "./run";
import { findWordTime } from "./word-time";

vi.mock("../ipc/ai", async (importOriginal) => {
  const real = await importOriginal<typeof import("../ipc/ai")>();
  const w = (start: number, text: string) => ({ start, end: start + 0.4, text, p: 0.9 });
  return {
    ...real,
    aiIpc: {
      ...real.aiIpc,
      transcribe: vi.fn(() =>
        Promise.resolve({
          language: "de",
          segments: [
            {
              start: 1,
              end: 9,
              text: "",
              words: [
                w(1, "Die"),
                w(1.5, "Giraffe,"),
                w(4, "noch"),
                w(6, "die"),
                w(6.5, "Giraffe!"),
              ],
            },
          ],
        }),
      ),
    },
  };
});

function video(id: string, seconds: number): MediaAsset {
  return {
    id,
    kind: "video",
    name: `${id}.mp4`,
    path: `C:/${id}.mp4`,
    fingerprint: { size: 1, mtime: "", partialHash: id },
    info: {
      duration: seconds * SEC,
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
  };
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await runTool(name, args);
  const text = r.content[0].type === "text" ? r.content[0].text : "";
  if (r.isError) throw new Error(text);
  return JSON.parse(text) as Record<string, unknown>;
}

const seq = () => selectRootSequence(useEditor.getState());
const main = () => seq().tracks[0].clips;
const transform = (i: number) => main()[i].effects.find((e) => e.effectId === "core.transform");

beforeEach(() => {
  useEditor.getState().replaceProject(createNewProject("T", "16:9"));
  useEditor.getState().dispatch(importMedia([video("a", 10)]));
  useUi.setState({ view: "editor", magnetic: true, linked: true, selectedClips: [] });
});

describe("word times", () => {
  const words = [
    { start: 1, end: 1.4, text: "Die", p: 1 },
    { start: 1.5, end: 1.9, text: "Giraffe,", p: 1 },
    { start: 6, end: 6.4, text: "die", p: 1 },
    { start: 6.5, end: 6.9, text: "Giraffe!", p: 1 },
  ];

  it("finds words and phrases ignoring case and punctuation", () => {
    expect(findWordTime(words, { word: "giraffe" })).toBe(1.5);
    expect(findWordTime(words, { word: "Giraffe", occurrence: 2 })).toBe(6.5);
    expect(findWordTime(words, { word: "die giraffe", after: 2, edge: "end" })).toBe(6.9);
    expect(findWordTime(words, { word: "giraffe", offset: -0.2 })).toBe(1.3);
    expect(() => findWordTime(words, { word: "Löwe" })).toThrow(/not spoken/);
    expect(() => findWordTime(words, { word: "giraffe", occurrence: 3 })).toThrow(/1.5, 6.5/);
  });

  it("binds tool times to words as they lie on the timeline", async () => {
    // Quelle 3–9 s ab Timeline 0: „Giraffe“ (Quelle 1,5 s) ist herausgeschnitten,
    // die zweite (Quelle 6,5 s) liegt bei Timeline 3,5 s.
    await call("vx_add_clip", { mediaId: "a", sourceIn: 3, sourceOut: 9 });
    await call("vx_seek", { time: { word: "giraffe" } });
    const { useTransport } = await import("../editor/transport");
    expect(useTransport.getState().playhead / SEC).toBeCloseTo(3.5, 1);
    // Die erste „Giraffe“ ist herausgeschnitten → auf der Timeline gibt es nur eine.
    await expect(call("vx_seek", { time: { word: "giraffe", occurrence: 2 } })).rejects.toThrow(
      /found at 3.5/,
    );
  });
});

describe("camera tools", () => {
  it("punches in by pattern around the origin", async () => {
    for (const [i, o] of [0, 2, 4].entries()) {
      await call("vx_add_clip", { mediaId: "a", sourceIn: o, sourceOut: o + 2 });
      expect(main()).toHaveLength(i + 1);
    }
    const r = await call("vx_punch_in", { pattern: [1, 1.2] });
    expect(r.applied).toEqual([
      { clipId: main()[0].id, scale: 1 },
      { clipId: main()[1].id, scale: 1.2 },
      { clipId: main()[2].id, scale: 1 },
    ]);
    expect(transform(1)?.params.scale.value).toBe(1.2);
    // Ursprung 50 %/38 %: Mitte rückt um 0,2 · 0,12 · 1080 nach unten
    expect(transform(1)?.params.position.value).toEqual([0, 25.9]);
  });

  it("shakes on a word and keeps the position afterwards", async () => {
    await call("vx_add_clip", { mediaId: "a", sourceIn: 0, sourceOut: 8 });
    await call("vx_shake", { at: { word: "noch" } });
    const kfs = transform(0)?.params.position.keyframes ?? [];
    expect(kfs).toHaveLength(6);
    expect(kfs[0].v).toEqual([0, 0]);
    expect(kfs[1].v).toEqual([-16, 8]);
    expect(kfs[5].v).toEqual([0, 0]);
    // beginnt am Wort (Quelle = Timeline, Raster 30 fps)
    expect(Math.abs(kfs[0].t / SEC - 4)).toBeLessThan(1 / 30);
    // zweiter Stoß später: der erste bleibt
    await call("vx_shake", { at: 6, strength: 0.5 });
    expect(transform(0)?.params.position.keyframes).toHaveLength(12);
  });
});

describe("project tools", () => {
  it("refuses unclear paths and reports the export state", async () => {
    await expect(call("vx_save_project")).rejects.toThrow(/no file yet/);
    await expect(call("vx_save_project", { path: "projekt.vxproj" })).rejects.toThrow(/absolute/);
    await expect(call("vx_export", { path: "C:/out/film.mov" })).rejects.toThrow(/\.mp4/);
    await call("vx_add_clip", { mediaId: "a", duration: 2 });
    await expect(call("vx_open_project", { path: "C:/x/y.vxproj" })).rejects.toThrow(
      /unsaved changes/,
    );
    expect(await call("vx_export_status")).toEqual({ state: "idle" });
  });
});
