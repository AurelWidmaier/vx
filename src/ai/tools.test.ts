import type { MediaAsset } from "@vx/shared-types";
import { beforeEach, describe, expect, it } from "vitest";
import { useUi } from "../app/ui-store";
import { importMedia } from "../editor/commands/media";
import { createNewProject } from "../editor/new-project";
import { selectRootSequence, useEditor } from "../editor/store";
import { FLICKS_PER_SECOND as SEC } from "../editor/time";
import { runTool } from "./run";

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

/** Werkzeug aufrufen, Ergebnis als JSON (Fehler werfen). */
async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await runTool(name, args);
  const text = r.content[0].type === "text" ? r.content[0].text : "";
  if (r.isError) throw new Error(text);
  return JSON.parse(text) as Record<string, unknown> & unknown[];
}

const seq = () => selectRootSequence(useEditor.getState());
const mainClips = () => seq().tracks[0].clips;

beforeEach(() => {
  useEditor.getState().replaceProject(createNewProject("T"));
  useEditor.getState().dispatch(importMedia([video("a", 10), video("b", 6)]));
  useUi.setState({ view: "editor", magnetic: true, linked: true, selectedClips: [] });
});

describe("AI tools", () => {
  it("places source ranges on the main track and reports them", async () => {
    const r = await call("vx_add_clip", { mediaId: "a", sourceIn: 2, sourceOut: 5 });
    const [clip] = r.added as Record<string, unknown>[];
    expect(clip).toMatchObject({ kind: "video", start: 0, end: 3, sourceIn: 2, sourceOut: 5 });
    await call("vx_add_clip", { mediaId: "b", duration: 2 });
    expect(mainClips().map((c) => [c.start / SEC, c.duration / SEC])).toEqual([
      [0, 3],
      [3, 2],
    ]);
    const project = await call("vx_get_project");
    const tracks = project.tracks as { main?: boolean; clips: { audioClipId?: string }[] }[];
    expect(tracks[0].main).toBe(true);
    expect(tracks[0].clips[0].audioClipId).toBeDefined();
  });

  it("makes a batch one undo step", async () => {
    const before = useEditor.getState().history.past.length;
    await call("vx_batch", {
      operations: [
        { tool: "vx_add_clip", arguments: { mediaId: "a", sourceOut: 2 } },
        { tool: "vx_add_clip", arguments: { mediaId: "b", sourceOut: 1 } },
        { tool: "vx_add_text", arguments: { text: "Hallo", start: 0, duration: 2 } },
      ],
    });
    expect(useEditor.getState().history.past.length).toBe(before + 1);
    await call("vx_undo");
    expect(mainClips()).toHaveLength(0);
  });

  it("merges calls with the same group into one undo step", async () => {
    const before = useEditor.getState().history.past.length;
    await call("vx_add_clip", { mediaId: "a", sourceOut: 2, group: "cut" });
    await call("vx_add_clip", { mediaId: "b", sourceOut: 1, group: "cut" });
    expect(useEditor.getState().history.past.length).toBe(before + 1);
    await call("vx_add_clip", { mediaId: "b", sourceOut: 1 });
    expect(useEditor.getState().history.past.length).toBe(before + 2);
  });

  it("stops a batch at the first error with the step number", async () => {
    await expect(
      call("vx_batch", {
        operations: [
          { tool: "vx_add_clip", arguments: { mediaId: "a", sourceOut: 2 } },
          { tool: "vx_add_clip", arguments: { mediaId: "nope" } },
        ],
      }),
    ).rejects.toThrow(/Step 2 \(vx_add_clip\).*Unknown media/);
  });

  it("trims and splits in seconds on the frame grid", async () => {
    const { added } = await call("vx_add_clip", { mediaId: "a" });
    const id = (added as { id: string }[])[0].id;
    await call("vx_trim_clip", { clipId: id, start: 1, end: 4.5 });
    // Magnetische Hauptspur: der Clip rückt an 0, Quelle beginnt bei 1 s.
    expect(mainClips()[0]).toMatchObject({ start: 0, duration: 3.5 * SEC, sourceIn: SEC });
    const split = await call("vx_split", { time: 1.0001 });
    // Nur das Bild – der eingebettete Ton steht als audioClipId daran.
    const pieces = split.added as { audioClipId?: string }[];
    expect(pieces).toHaveLength(1);
    expect(pieces[0].audioClipId).toBeDefined();
    expect(mainClips().map((c) => c.duration / SEC)).toEqual([1, 2.5]);
  });

  it("sets keyframes in clip time with easing and validates values", async () => {
    const { added } = await call("vx_add_clip", { mediaId: "a", sourceIn: 3, sourceOut: 6 });
    const id = (added as { id: string }[])[0].id;
    await call("vx_set_keyframes", {
      clipId: id,
      effect: "core.transform",
      param: "scale",
      keyframes: [
        { time: 0, value: 1 },
        { time: 2, value: 1.3, easing: "easeOut" },
      ],
    });
    const transform = mainClips()[0].effects.find((e) => e.effectId === "core.transform");
    const kfs = transform?.params.scale.keyframes ?? [];
    // Mediaclips: Keyframes in Quellzeit (3 s + Zeit im Clip).
    expect(kfs.map((k) => k.t / SEC)).toEqual([3, 5]);
    expect(kfs[1].interp).toBe("bezier");
    const info = await call("vx_get_project");
    const clip = (info.tracks as { clips: { effects: unknown }[] }[])[0].clips[0];
    expect(JSON.stringify(clip.effects)).toContain('"time":2');
    await expect(
      call("vx_set_params", { clipId: id, effect: "core.transform", values: { position: 5 } }),
    ).rejects.toThrow(/expects \[x, y\]/);
  });

  it("styles a clip with corners, border and shadow", async () => {
    const { added } = await call("vx_add_clip", { mediaId: "a", duration: 3 });
    const id = (added as { id: string }[])[0].id;
    await call("vx_set_params", {
      clipId: id,
      effect: "core.style",
      values: { radius: 40, shadowOpacity: 0.5, shadowOffset: [0, 30] },
    });
    const style = mainClips()[0].effects.find((e) => e.effectId === "core.style");
    expect(style?.params.radius.value).toBe(40);
    expect(style?.params.shadowOffset.value).toEqual([0, 30]);
    await call("vx_set_keyframes", {
      clipId: id,
      effect: "core.style",
      param: "radius",
      keyframes: [
        { time: 0, value: 0 },
        { time: 1, value: 60, easing: "power2.out" },
      ],
    });
    expect(style?.params.radius.keyframes).toBeUndefined(); // alter Stand (Immer)
    const after = mainClips()[0].effects.find((e) => e.effectId === "core.style");
    expect(after?.params.radius.keyframes?.length).toBe(2);
  });

  it("adds masks through vx_add_effect and edits them by ref", async () => {
    const { added } = await call("vx_add_clip", { mediaId: "a", duration: 3 });
    const id = (added as { id: string }[])[0].id;
    const refs = (await call("vx_add_effect", {
      effect: "core.mask",
      clipIds: [id],
      shape: "circle",
      values: { feather: 0.4, invert: true },
    })) as unknown as { clipId: string; ref: string }[];
    expect(refs).toHaveLength(1);
    expect(refs[0].ref).toMatch(/^core\.mask#/);
    const mask = mainClips()[0].effects.find((e) => e.effectId === "core.mask");
    expect(mask?.params.shape.value).toBe("circle");
    expect(mask?.params.feather.value).toBe(0.4);
    expect(mask?.params.invert.value).toBe(true);
    await call("vx_set_params", { clipId: id, effect: refs[0].ref, values: { feather: 0.1 } });
    const after = mainClips()[0].effects.find((e) => e.effectId === "core.mask");
    expect(after?.params.feather.value).toBe(0.1);
    await expect(call("vx_add_effect", { effect: "core.mask", shape: "star" })).rejects.toThrow(
      /clipIds/,
    );
    await expect(
      call("vx_add_effect", { effect: "core.mask", clipIds: [id], shape: "star" }),
    ).rejects.toThrow(/shape must be/);
  });

  it("adds a text from a template with its animation", async () => {
    const text = await call("vx_add_text", {
      text: "Los *geht's*",
      template: "typography",
      start: 1,
    });
    expect(text).toMatchObject({ kind: "text", start: 1, text: "Los *geht's*" });
    const clip = seq()
      .tracks.flatMap((t) => t.clips)
      .find((c) => c.id === text.id);
    expect(clip?.effects.some((e) => e.effectId === "core.animation")).toBe(true);
    const after = await call("vx_set_params", {
      clipId: text.id,
      effect: "generator",
      values: { size: 120 },
    });
    expect((after.params as Record<string, unknown>).size).toBe(120);
  });

  it("puts a transition on the cut after a clip", async () => {
    await call("vx_add_clip", { mediaId: "a", sourceOut: 3 });
    await call("vx_add_clip", { mediaId: "b", sourceOut: 3 });
    const first = mainClips()[0].id;
    const tr = await call("vx_set_transition", {
      fromClipId: first,
      transition: "gl.fade",
      duration: 1,
    });
    expect(tr).toMatchObject({ from: first, duration: 1 });
    await call("vx_set_transition", { fromClipId: first, transition: "none" });
    expect(seq().tracks[0].transitions).toHaveLength(0);
  });

  it("refuses editor tools without an open project", async () => {
    useUi.setState({ view: "home" });
    await expect(call("vx_get_project")).rejects.toThrow(/No project is open/);
  });

  it("lists catalogs", async () => {
    const transitions = await call("vx_catalog", { kind: "transitions" });
    expect(transitions.some((t) => (t as { id: string }).id === "gl.fade")).toBe(true);
    const params = await call("vx_catalog", { kind: "params", effect: "core.transform" });
    expect(params.note).toMatch(/sequence pixels/);
  });
});
