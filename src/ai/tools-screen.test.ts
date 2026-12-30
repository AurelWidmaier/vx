import type { MediaAsset } from "@vx/shared-types";
import { beforeEach, describe, expect, it } from "vitest";
import { useUi } from "../app/ui-store";
import { importMedia } from "../editor/commands/media";
import { createNewProject } from "../editor/new-project";
import { selectRootSequence, useEditor } from "../editor/store";
import { FLICKS_PER_SECOND as SEC } from "../editor/time";
import { runTool } from "./run";

function video(id: string): MediaAsset {
  return {
    id,
    kind: "video",
    name: `${id}.mp4`,
    path: `C:/${id}.mp4`,
    fingerprint: { size: 1, mtime: "", partialHash: id },
    info: {
      duration: 20 * SEC,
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
    },
  };
}

/** Kennung des eingefügten Videoclips (`vx_add_clip` meldet `added`). */
async function addClip(args: Record<string, unknown>): Promise<string> {
  const r = (await call("vx_add_clip", args)) as { added: { id: string; kind: string }[] };
  const v = r.added.find((c) => c.kind !== "audio") ?? r.added[0];
  return v.id;
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await runTool(name, args);
  const text = r.content[0].type === "text" ? r.content[0].text : "";
  if (r.isError) throw new Error(text);
  return JSON.parse(text) as Record<string, unknown>;
}

const videoTracks = () =>
  selectRootSequence(useEditor.getState()).tracks.filter((t) => t.kind === "video");

beforeEach(() => {
  useEditor
    .getState()
    .replaceProject(
      createNewProject("T", { width: 1080, height: 1920, frameRate: { num: 30, den: 1 } }),
    );
  useEditor.getState().dispatch(importMedia([video("cam"), video("screen")]));
  useUi.setState({ view: "editor", magnetic: true, linked: true, selectedClips: [] });
});

describe("vx_screen_card", () => {
  it("styles the overlay, animates it and blurs the main track below it", async () => {
    await addClip({ mediaId: "cam", sourceIn: 0, sourceOut: 10 });
    const cardId = await addClip({
      mediaId: "screen",
      sourceIn: 0,
      sourceOut: 4,
      at: 2,
      overlay: true,
    });
    const r = await call("vx_screen_card", { clipId: cardId });
    const bgId = r.backgroundClipId as string;
    // Reihenfolge: Hauptspur, Hintergrund, Karte
    expect(videoTracks().map((t) => t.clips.map((c) => c.id))).toEqual([
      [expect.any(String)],
      [bgId],
      [cardId],
    ]);
    const c = videoTracks()[2].clips[0];
    const fx = (id: string) => c.effects.find((e) => e.effectId === id);
    expect(fx("core.style")?.params.radius.value).toBe(22);
    expect(fx("core.transform")?.params.scale.value).toBeCloseTo(1660 / 1920);
    expect(fx("core.opacity")?.params.opacity.keyframes?.map((k) => k.v)).toEqual([0, 1, 1, 0]);
    // Ein-/Ausflug: 420 px auf 1080 px Breite (9:16) → 236 px
    const pos = fx("core.transform")?.params.position.keyframes?.map((k) => k.v);
    expect(pos).toEqual([
      [236, 0],
      [0, 0],
      [0, 0],
      [-236, 0],
    ]);
    expect(fx("fx.blur")?.params.radius.keyframes?.[0].v).toBe(1);
    const bg = videoTracks()[1].clips[0];
    expect(bg).toMatchObject({ start: 2 * SEC, duration: 4 * SEC, generatorId: "core.adjustment" });
    expect(bg.effects.map((e) => e.effectId)).toEqual(["core.opacity", "core.grade", "fx.blur"]);
    expect(bg.effects[0].params.opacity.keyframes?.map((k) => k.v)).toEqual([0, 1, 1, 0]);

    // Nochmals: ersetzt den Hintergrund statt einen zweiten anzulegen.
    const again = await call("vx_screen_card", { clipId: cardId, mode: "full" });
    expect(again.replacedBackground).toEqual([bgId]);
    expect(again.backgroundClipId).toBeUndefined();
    const all = videoTracks().flatMap((t) => t.clips);
    expect(all.filter((x) => x.type === "generator")).toHaveLength(0);
  });

  it("refuses clips on the main track", async () => {
    const main = await addClip({ mediaId: "cam", sourceIn: 0, sourceOut: 5 });
    await expect(call("vx_screen_card", { clipId: main })).rejects.toThrow(/above the main/);
  });
});
