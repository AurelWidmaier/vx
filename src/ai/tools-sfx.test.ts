import type { MediaAsset } from "@vx/shared-types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUi } from "../app/ui-store";
import { importMedia } from "../editor/commands/media";
import { createNewProject } from "../editor/new-project";
import { selectRootSequence, useEditor } from "../editor/store";
import { FLICKS_PER_SECOND as SEC } from "../editor/time";
import { runTool } from "./run";

function sound(id: string, seconds: number): MediaAsset {
  return {
    id,
    kind: "audio",
    name: `${id}.wav`,
    path: `C:/sfx/${id}.wav`,
    fingerprint: { size: 1, mtime: "", partialHash: id },
    info: {
      duration: seconds * SEC,
      audio: { sampleRate: 48000, channels: 2, codec: "pcm_s24le" },
    },
  };
}

// Tauri: Liste und Datei; Import legt das Medium direkt an (wie nach dem Prüfen in Rust).
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  invoke: vi.fn((cmd: string, args?: { id: string }) => {
    if (cmd === "sfx_catalog") {
      return Promise.resolve({
        categories: { vx: { de: "VX", en: "VX" } },
        sounds: [
          {
            id: "vx.whoosh",
            file: "",
            label: "Whoosh",
            labelDe: "Whoosh",
            category: "vx",
            duration: 0.45,
            source: "VX Studio",
            license: "",
            peak: 0.55,
          },
          {
            id: "vx.pop",
            file: "",
            label: "Pop",
            category: "vx",
            duration: 0.14,
            source: "VX Studio",
            license: "",
          },
          {
            id: "kenney-glass-001",
            file: "sfx/x.ogg",
            label: "Glass break",
            category: "impact",
            duration: 1,
            source: "Kenney",
            license: "CC0",
          },
        ],
      });
    }
    if (cmd === "ensure_sfx") return Promise.resolve(`C:/sfx/${args?.id ?? ""}.wav`);
    return Promise.reject(new Error(`unerwartet: ${cmd}`));
  }),
}));
vi.mock("../editor/media-import", () => ({
  importPaths: vi.fn((paths: string[]) => {
    const id = paths[0].split("/").pop()?.replace(".wav", "") ?? "";
    const length = id === "vx.whoosh" ? 0.45 : 0.14;
    const asset = sound(id, length);
    if (!(id in useEditor.getState().project.media)) {
      useEditor.getState().dispatch(importMedia([asset]));
    }
    return Promise.resolve({ added: [asset], existing: [], failures: [] });
  }),
}));

async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await runTool(name, args);
  const text = r.content[0].type === "text" ? r.content[0].text : "";
  if (r.isError) throw new Error(text);
  return JSON.parse(text) as Record<string, unknown>;
}

const audioClips = () =>
  selectRootSequence(useEditor.getState())
    .tracks.filter((t) => t.kind === "audio")
    .flatMap((t) => t.clips);

beforeEach(() => {
  useEditor.getState().replaceProject(createNewProject("T", "16:9"));
  useUi.setState({ view: "editor", magnetic: true, linked: true, selectedClips: [] });
});

describe("sound effect tools", () => {
  it("lists and filters sounds", async () => {
    const all = await call("vx_sfx_list");
    expect(all.total).toBe(3);
    const vx = await call("vx_sfx_list", { category: "vx" });
    expect((vx.sounds as { id: string }[]).map((s) => s.id)).toEqual(["vx.whoosh", "vx.pop"]);
    const glass = await call("vx_sfx_list", { query: "glass" });
    expect(glass.total).toBe(1);
  });

  it("puts the loudest point of a whoosh on the event, pops start on it", async () => {
    await call("vx_add_sfx", { sound: "whoosh", at: 2 });
    await call("vx_add_sfx", { sound: "pop", at: 3, gainDb: -6 });
    const [whoosh, pop] = [...audioClips()].sort((a, b) => a.start - b.start);
    // 2 s − 0,55 · 0,45 s = 1,7525 s → aufs 30-fps-Raster
    expect(Math.abs(whoosh.start / SEC - 1.7525)).toBeLessThan(1 / 30);
    expect(pop.start / SEC).toBeCloseTo(3, 5);
    const volume = pop.effects.find((e) => e.effectId === "core.volume");
    expect(volume?.params.gainDb.value).toBe(-6);
  });

  it("trims the front when the event is right at the start", async () => {
    await call("vx_add_sfx", { sound: "vx.whoosh", at: 0.1 });
    const [clip] = audioClips();
    expect(clip.start).toBe(0);
    expect(clip.type === "media" && clip.sourceIn > 0).toBe(true);
    await expect(call("vx_add_sfx", { sound: "laser", at: 1 })).rejects.toThrow(/Unknown sound/);
  });
});
