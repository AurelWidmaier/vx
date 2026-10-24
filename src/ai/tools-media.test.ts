import type { MediaAsset } from "@vx/shared-types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUi } from "../app/ui-store";
import { importMedia } from "../editor/commands/media";
import { createNewProject } from "../editor/new-project";
import { useEditor } from "../editor/store";
import { FLICKS_PER_SECOND as SEC } from "../editor/time";
import { aiIpc } from "../ipc/ai";
import { runTool } from "./run";
import { sampleTimes, soundSegments } from "./tools-media";

vi.mock("../ipc/ai", async (importOriginal) => {
  const real = await importOriginal<typeof import("../ipc/ai")>();
  return {
    ...real,
    aiIpc: {
      ...real.aiIpc,
      mediaFrames: vi.fn((_p: string, _k: string, _t: string, times: number[]) =>
        Promise.resolve((times.length ? times : [0]).map((t) => `C:/cache/ai/f-${t}.jpg`)),
      ),
      sequenceFrames: vi.fn((_j: string, times: number[]) =>
        Promise.resolve(times.map((t) => `C:/cache/ai/s-${t}.jpg`)),
      ),
      whisperReady: vi.fn(() => Promise.resolve(true)),
      transcribe: vi.fn(() =>
        Promise.resolve({
          language: "de",
          segments: [
            {
              start: 0.5,
              end: 3,
              text: "Hallo und willkommen.",
              words: [
                { start: 0.5, end: 0.9, text: "Hallo", p: 0.9 },
                { start: 1, end: 1.3, text: "und", p: 0.9 },
                { start: 1.4, end: 2.2, text: "willkommen.", p: 0.8 },
              ],
            },
            {
              start: 6,
              end: 8,
              text: "Später mehr.",
              words: [
                { start: 6, end: 6.6, text: "Später", p: 0.9 },
                { start: 6.7, end: 7.2, text: "mehr.", p: 0.9 },
              ],
            },
          ],
        }),
      ),
      analyzeMedia: vi.fn(() =>
        Promise.resolve({
          scenes: [2.1],
          silences: [
            [0, 0.5],
            [3, 3.6],
          ],
        }),
      ),
    },
  };
});

function asset(id: string, kind: MediaAsset["kind"], seconds: number): MediaAsset {
  return {
    id,
    kind,
    name: id,
    path: `C:/${id}`,
    fingerprint: { size: 1, mtime: "", partialHash: `hash-${id}` },
    info: {
      duration: seconds * SEC,
      ...(kind !== "audio"
        ? {
            video: {
              width: 1920,
              height: 1080,
              rotation: 0,
              frameRate: { num: 30, den: 1 },
              vfr: false,
              codec: "hevc",
              bitDepth: 10,
              color: {
                primaries: "bt2020",
                transfer: "arib-std-b67",
                matrix: "bt2020nc",
                range: "limited",
              },
            },
          }
        : {}),
      ...(kind !== "image" ? { audio: { sampleRate: 48000, channels: 2, codec: "aac" } } : {}),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useEditor.getState().replaceProject(createNewProject("T"));
  useEditor
    .getState()
    .dispatch(
      importMedia([asset("v", "video", 10), asset("i", "image", 0), asset("a", "audio", 5)]),
    );
  useUi.setState({ view: "editor", magnetic: true, linked: true });
});

describe("media helpers", () => {
  it("spreads sample times over the middle of equal sections", () => {
    expect(sampleTimes(0, 8, 4)).toEqual([1, 3, 5, 7]);
    expect(sampleTimes(2, 2, 3)).toEqual([2, 2, 2]);
    expect(sampleTimes(0, 10, 100)).toHaveLength(16);
  });

  it("derives sound segments between pauses", () => {
    expect(
      soundSegments(5, [
        [0, 0.5],
        [3, 3.6],
      ]),
    ).toEqual([
      [0.5, 3],
      [3.6, 5],
    ]);
    expect(soundSegments(1, [[0.05, 0.95]])).toEqual([]);
  });
});

describe("media tools", () => {
  it("returns labelled source frames as image paths", async () => {
    const r = await runTool("vx_media_frames", { mediaId: "v", count: 2 });
    expect(r.isError).toBeUndefined();
    expect(r.content.map((c) => (c.type === "text" ? c.text : c.path)).slice(1)).toEqual([
      "t=2.5s",
      "C:/cache/ai/f-2.5.jpg",
      "t=7.5s",
      "C:/cache/ai/f-7.5.jpg",
    ]);
    // HDR-Material: Transfer geht mit, damit Rust tonemappt.
    expect(aiIpc.mediaFrames).toHaveBeenCalledWith(
      "C:/v",
      "hash-v",
      "arib-std-b67",
      [2.5, 7.5],
      480,
    );
  });

  it("clamps times to the file end and takes one frame of an image", async () => {
    await runTool("vx_media_frames", { mediaId: "v", times: [12] });
    expect(vi.mocked(aiIpc.mediaFrames).mock.calls[0][3]).toEqual([9.95]);
    await runTool("vx_media_frames", { mediaId: "i", count: 5 });
    expect(vi.mocked(aiIpc.mediaFrames).mock.calls[1][3]).toEqual([]);
    const audio = await runTool("vx_media_frames", { mediaId: "a" });
    expect(audio.isError).toBe(true);
  });

  it("renders sequence frames from the current project", async () => {
    const empty = await runTool("vx_render_frames", {});
    expect(empty.isError).toBe(true);
    await runTool("vx_add_clip", { mediaId: "v", sourceOut: 4 });
    const r = await runTool("vx_render_frames", { times: [1, 9] });
    expect(r.isError).toBeUndefined();
    const [json, ts] = vi.mocked(aiIpc.sequenceFrames).mock.calls[0];
    expect(ts).toEqual([1, 3.95]);
    expect(JSON.parse(json).id).toBe(useEditor.getState().project.id);
  });

  it("transcribes with word timings, limited to a range", async () => {
    const r = await runTool("vx_transcribe", { mediaId: "v", to: 4 });
    const text = r.content[0].type === "text" ? r.content[0].text : "";
    const out = JSON.parse(text) as { language: string; segments: { words: unknown[] }[] };
    expect(out.language).toBe("de");
    expect(out.segments).toHaveLength(1);
    expect(out.segments[0].words[0]).toEqual([0.5, 0.9, "Hallo"]);
    expect((await runTool("vx_transcribe", { mediaId: "i" })).isError).toBe(true);
  });

  it("creates captions that follow the edit as one undo step", async () => {
    // Quelle 1–7 s ab Timeline 0: „Hallo“ (0,5 s) liegt davor und entfällt.
    await runTool("vx_add_clip", { mediaId: "v", sourceIn: 1, sourceOut: 7 });
    const before = useEditor.getState().history.past.length;
    const r = await runTool("vx_auto_subtitles", {});
    expect(r.isError).toBeUndefined();
    expect(useEditor.getState().history.past.length).toBe(before + 1);
    const seq = useEditor.getState().project.sequences[useEditor.getState().project.rootSequenceId];
    const texts = seq.tracks
      .flatMap((t) => t.clips)
      .filter((c) => c.type === "generator")
      .map((c) => [c.type === "generator" ? c.params.text.value : "", c.start / SEC]);
    expect(texts).toEqual([
      ["und willkommen.", 0],
      ["Später", 5],
    ]);
  });

  it("analyses scenes and sound", async () => {
    const r = await runTool("vx_analyze_media", { mediaId: "v" });
    const text = r.content[0].type === "text" ? r.content[0].text : "";
    expect(JSON.parse(text)).toMatchObject({
      scenes: [2.1],
      sound: [
        [0.5, 3],
        [3.6, 10],
      ],
    });
  });
});
