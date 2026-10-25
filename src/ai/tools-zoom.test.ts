import type { MediaAsset } from "@vx/shared-types";
import { beforeEach, describe, expect, it } from "vitest";
import { useUi } from "../app/ui-store";
import { importMedia } from "../editor/commands/media";
import { createNewProject } from "../editor/new-project";
import { selectRootSequence, useEditor } from "../editor/store";
import { FLICKS_PER_SECOND as SEC } from "../editor/time";
import { runTool } from "./run";

/** Bildschirmaufnahme 1920×1080 bzw. hochkant gespeichertes Handyvideo (Drehung 90°). */
function video(id: string, rotation = 0): MediaAsset {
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
        rotation,
        frameRate: { num: 30, den: 1 },
        vfr: false,
        codec: "h264",
        bitDepth: 8,
        color: { primaries: "bt709", transfer: "bt709", matrix: "bt709", range: "limited" },
      },
    },
  };
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await runTool(name, args);
  const text = r.content[0].type === "text" ? r.content[0].text : "";
  if (r.isError) throw new Error(text);
  return JSON.parse(text) as Record<string, unknown>;
}

const clip = () => selectRootSequence(useEditor.getState()).tracks[0].clips[0];
const effect = (id: string) => clip().effects.find((e) => e.effectId === id);

beforeEach(async () => {
  useEditor.getState().replaceProject(createNewProject("T"));
  useEditor.getState().dispatch(importMedia([video("s"), video("p", 90)]));
  useUi.setState({ view: "editor", magnetic: true, linked: true, selectedClips: [] });
});

describe("zoom and redact tools", () => {
  it("zooms into a region and back with a highlight frame", async () => {
    await call("vx_add_clip", { mediaId: "s", sourceIn: 2, sourceOut: 10 });
    const r = await call("vx_zoom_region", {
      clipId: clip().id,
      region: [1375, 30, 1905, 560],
      scale: 1.7,
      at: 1,
    });
    expect(r.zoom).toEqual({ scale: 1.7, in: 1, full: 1.65, out: 4.05 });
    const zoom = effect("core.zoom");
    // Mitte der Region in Anteilen, fest
    const center = zoom?.params.center.value as number[];
    expect(center[0]).toBeCloseTo((1375 + 1905) / 2 / 1920);
    expect(center[1]).toBeCloseTo((30 + 560) / 2 / 1080);
    // Keyframes in Quellzeit (Clip beginnt bei Quelle 2 s): 1 → 1,7 → 1,7 → 1, auf das
    // 30-fps-Raster gerastet – Vergleich in Bildern (1,65 s = Bild 49,5 → ein Nachbarbild).
    const scale = zoom?.params.scale.keyframes ?? [];
    expect(scale.map((k) => k.v)).toEqual([1, 1.7, 1.7, 1]);
    const frames = scale.map((k) => (k.t / SEC) * 30);
    const want = [90, 109.5, 181.5, 198];
    frames.forEach((f, i) => {
      expect(Number.isInteger(Math.round(f * 1000) / 1000)).toBe(true);
      expect(Math.abs(f - want[i])).toBeLessThanOrEqual(0.5);
    });
    expect(scale[0].interp).toBe("bezier");
    expect(scale[1].interp).toBe("hold");
    expect(zoom?.params.frameProgress.keyframes?.map((k) => k.v)).toEqual([0, 1]);
    expect(zoom?.params.frameMin.value).toEqual([1375 / 1920, 30 / 1080]);
  });

  it("uses the picture as displayed for rotated phone videos", async () => {
    await call("vx_add_clip", { mediaId: "p", duration: 5 });
    // Hochkant angezeigt: 1080 breit, 1920 hoch
    await call("vx_zoom_region", { clipId: clip().id, region: [0, 1440, 540, 1920], frame: false });
    const zoom = effect("core.zoom");
    expect(zoom?.params.center.value).toEqual([0.25, 0.875]);
    // Standard: Region füllt das Bild bis auf 10 % Luft
    expect(zoom?.params.scale.keyframes?.[1].v).toBeCloseTo(0.9 / 0.5);
    expect(zoom?.params.frameProgress.keyframes).toBeUndefined();
    await expect(
      call("vx_zoom_region", { clipId: clip().id, region: [2000, 3000, 2100, 3100] }),
    ).rejects.toThrow(/empty or outside/);
  });

  it("redacts a region, optionally only for a while", async () => {
    await call("vx_add_clip", { mediaId: "s", duration: 6 });
    const r = await call("vx_redact", {
      clipId: clip().id,
      region: [480, 270, 960, 540],
      from: 1,
      to: 3,
    });
    expect(r.ref).toMatch(/^core\.redact#/);
    const redact = effect("core.redact");
    expect(redact?.params.center.value).toEqual([0.375, 0.375]);
    const size = redact?.params.size.keyframes ?? [];
    expect(size.map((k) => [k.t / SEC, k.v, k.interp])).toEqual([
      [0, [0, 0], "hold"],
      [1, [0.25, 0.25], "hold"],
      [3, [0, 0], "hold"],
    ]);
    // Zweite Unkenntlich-Fläche = eigene Instanz
    await call("vx_redact", { clipId: clip().id, region: [0, 0, 100, 100] });
    expect(clip().effects.filter((e) => e.effectId === "core.redact")).toHaveLength(2);
  });
});
