import type { MediaAsset } from "@vx/shared-types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUi } from "../app/ui-store";
import { chainBefore, gradeLayers } from "../editor/commands/grade";
import { importMedia } from "../editor/commands/media";
import { createNewProject } from "../editor/new-project";
import { selectRootSequence, useEditor } from "../editor/store";
import { FLICKS_PER_SECOND as SEC } from "../editor/time";
import { setActivePreview } from "../engine/preview-probe";
import { runTool } from "./run";

// Echter WASM-Kern (Weißabgleich, Auto), aus der Datei statt per URL geladen.
vi.mock("../engine/core", async () => {
  const w = await import("../engine/core-wasm/vx_core_wasm");
  const { readFileSync: read } = await import("node:fs");
  w.initSync({
    module: read(new URL("../engine/core-wasm/vx_core_wasm_bg.wasm", import.meta.url)),
  });
  return { loadCore: () => Promise.resolve(w), coreIfLoaded: () => w };
});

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

async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await runTool(name, args);
  const text = r.content[0].type === "text" ? r.content[0].text : "";
  if (r.isError) throw new Error(text);
  return JSON.parse(text) as Record<string, unknown>;
}

const clip = () => selectRootSequence(useEditor.getState()).tracks[0].clips[0];

/** Vorschau-Ersatz: jede Messung liefert dieselbe Farbe (linear). */
function fakePreview(rgb: [number, number, number], pixels = 1) {
  const probes: unknown[] = [];
  setActivePreview({
    probe: (req) => {
      probes.push(req);
      const data = new Float32Array(pixels * 4);
      for (let i = 0; i < pixels; i++) data.set([...rgb, 1], i * 4);
      return Promise.resolve({ width: pixels, height: 1, data });
    },
  });
  return probes;
}

beforeEach(async () => {
  setActivePreview(null);
  useEditor.getState().replaceProject(createNewProject("T"));
  useEditor.getState().dispatch(importMedia([video("v")]));
  useUi.setState({ view: "editor", magnetic: true, linked: true, selectedClips: [] });
  await call("vx_add_clip", { mediaId: "v", sourceIn: 0, sourceOut: 4 });
});

describe("color tools", () => {
  it("set values on the first layer (created on first use) in one undo step", async () => {
    const before = useEditor.getState().history.past.length;
    const r = await call("vx_color_set", {
      clipIds: [clip().id],
      values: { exposure: 0.5, contrast: 2, temperature: 0.2 },
    });
    const layers = (r.clips as { layers: { edited: Record<string, unknown> }[] }[])[0].layers;
    // Kontrast auf die Manifest-Grenze geklemmt.
    expect(layers[0].edited).toMatchObject({ exposure: 0.5, contrast: 1, temperature: 0.2 });
    expect(useEditor.getState().history.past.length).toBe(before + 1);
    await expect(
      call("vx_color_set", { clipIds: [clip().id], values: { sparkle: 1 } }),
    ).rejects.toThrow(/Unknown grade value/);
  });

  it("adds, names, reorders and reads layers", async () => {
    await call("vx_color_set", { clipIds: [clip().id], values: { saturation: -0.3 } });
    await call("vx_color_set", {
      clipIds: [clip().id],
      newLayer: "Look",
      values: { fade: 0.4 },
    });
    let layers = gradeLayers(clip());
    expect(layers.map((e) => e.params.name?.value)).toEqual(["", "Look"]);
    await call("vx_color_layer", { clipId: clip().id, action: "moveUp", layerId: layers[1].id });
    layers = gradeLayers(clip());
    expect(layers[0].params.name?.value).toBe("Look");
    // Die Pipette der zweiten Ebene misst nach der ersten.
    expect(chainBefore(clip(), layers[1].id)).toContain(layers[0].id);
    const r = await call("vx_color_get", { clipId: clip().id });
    expect((r.layers as { name: string }[]).map((l) => l.name)).toEqual(["Look", "Layer 2"]);
    expect(r.params).toHaveProperty("exposure");
  });

  it("white balance eyedropper neutralizes the picked color", async () => {
    const probes = fakePreview([0.18, 0.2, 0.28]);
    const r = await call("vx_color_pick", {
      clipId: clip().id,
      kind: "whiteBalance",
      point: [960, 540],
    });
    const values = r.values as { temperature: number; tint: number };
    // zu blau → wärmer
    expect(values.temperature).toBeGreaterThan(0.1);
    expect(probes[0]).toMatchObject({ clipId: clip().id, at: [0.5, 0.5], radius: 2 });
    const layer = gradeLayers(clip())[0];
    expect(layer.params.temperature.value).toBe(values.temperature);
  });

  it("auto suggests exposure for a dark picture and fails without a preview", async () => {
    await expect(call("vx_color_auto", { clipId: clip().id })).rejects.toThrow(/measure/);
    fakePreview([0.01, 0.012, 0.011], 64);
    const r = await call("vx_color_auto", { clipId: clip().id });
    expect((r.values as { exposure: number }).exposure).toBeGreaterThan(1);
    expect(gradeLayers(clip())[0].params.exposure.value).toBeGreaterThan(1);
  });
});
