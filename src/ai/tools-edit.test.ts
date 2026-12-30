import type { MediaAsset } from "@vx/shared-types";
import { beforeEach, describe, expect, it } from "vitest";
import { useUi } from "../app/ui-store";
import { importMedia } from "../editor/commands/media";
import { createNewProject } from "../editor/new-project";
import { selectRootSequence, useEditor } from "../editor/store";
import { FLICKS_PER_SECOND as SEC } from "../editor/time";
import { runTool as runRaw } from "./run";

const video = (id: string): MediaAsset => ({
  id,
  kind: "video",
  name: id,
  path: `C:/${id}`,
  fingerprint: { size: 1, mtime: "", partialHash: id },
  info: {
    duration: 10 * SEC,
    video: {
      width: 1080,
      height: 1920,
      rotation: 0,
      frameRate: { num: 25, den: 1 },
      vfr: false,
      codec: "h264",
      bitDepth: 8,
      color: { primaries: "bt709", transfer: "bt709", matrix: "bt709", range: "limited" },
    },
    audio: { sampleRate: 48000, channels: 2, codec: "aac" },
  },
});

/** Werkzeug aufrufen und die JSON-Antwort lesen; Werkzeugfehler werden geworfen. */
async function runTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  const r = await runRaw(name, args);
  const first = r.content[0];
  const text = first?.type === "text" ? first.text : "";
  if (r.isError) throw new Error(text);
  return JSON.parse(text);
}

const seq = () => selectRootSequence(useEditor.getState());
const mainIds = () => seq().tracks[0].clips.map((c) => c.id);

describe("editing tools", () => {
  beforeEach(async () => {
    useEditor.getState().replaceProject(createNewProject("T"));
    useUi.setState({ view: "editor", magnetic: true, linked: true, autoFormat: false });
    useEditor.getState().dispatch(importMedia([video("m")]));
    for (let i = 0; i < 3; i++) {
      await runTool("vx_add_clip", { mediaId: "m", sourceIn: 3, sourceOut: 7 });
    }
  });

  it("rolls, slips and slides and reports limits", async () => {
    const [a, b] = mainIds();
    expect(await runTool("vx_roll", { clipId: a, by: 1 })).toMatchObject({ applied: 1 });
    expect(seq().tracks[0].clips[0].duration).toBe(5 * SEC);
    expect(await runTool("vx_slip", { clipId: b, by: 60 })).toMatchObject({
      applied: 3,
      note: expect.stringContaining("Limited") as string,
    });
    expect(await runTool("vx_slide", { clipId: b, by: -1 })).toMatchObject({ applied: -1 });
    await expect(runTool("vx_slide", { clipId: a, by: 1 })).rejects.toThrow(/before and after/);
  });

  it("adds, changes and deletes tracks", async () => {
    const t = (await runTool("vx_track", { kind: "video", name: "Titel", locked: true })) as {
      id: string;
    };
    expect(t).toMatchObject({ kind: "video", name: "Titel", locked: true });
    await runTool("vx_track", { trackId: t.id, locked: false });
    await runTool("vx_track", { trackId: t.id, delete: true });
    expect(seq().tracks.some((x) => x.id === t.id)).toBe(false);
    await expect(
      runTool("vx_track", { trackId: seq().tracks[0].id, delete: true }),
    ).rejects.toThrow(/main track/);
  });

  it("moves a clip onto a new track", async () => {
    const [, b] = mainIds();
    await runTool("vx_move_clip", { clipId: b, start: 1, newTrack: "above" });
    const at = seq().tracks.findIndex((x) => x.clips.some((c) => c.id === b));
    expect(at).toBe(1);
    expect(seq().tracks[1].clips[0].start).toBe(SEC);
  });

  it("sets exact formats and lets a new project follow the first clip", async () => {
    await runTool("vx_set_format", { width: 3840, height: 2160, fps: 23.976 });
    expect(seq().format).toMatchObject({ width: 3840, frameRate: { num: 24000, den: 1001 } });
    await expect(runTool("vx_set_format", { width: 101, height: 100 })).rejects.toThrow(/even/);
    await expect(runTool("vx_set_format", { width: 1920 })).rejects.toThrow(/together/);

    useEditor.getState().markSaved("C:/x.vxproj");
    await runTool("vx_new_project", { name: "Neu" });
    expect(useUi.getState().autoFormat).toBe(true);
    useEditor.getState().dispatch(importMedia([video("m")]));
    await runTool("vx_add_clip", { mediaId: "m" });
    expect(seq().format).toMatchObject({ width: 1080, height: 1920, frameRate: { num: 25 } });
    expect(useUi.getState().autoFormat).toBe(false);
  });

  it("switches clips and timeline options", async () => {
    const [a] = mainIds();
    await runTool("vx_enable_clips", { clipIds: [a], enabled: false });
    expect(seq().tracks[0].clips[0].enabled).toBe(false);
    expect(await runTool("vx_timeline_settings", { magnetic: false })).toMatchObject({
      magnetic: false,
      linked: true,
    });
  });
});
