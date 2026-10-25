/// <reference types="node" />
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useUi } from "../app/ui-store";
import { createNewProject } from "../editor/new-project";
import { selectRootSequence, useEditor } from "../editor/store";
import { FLICKS_PER_SECOND as SEC } from "../editor/time";
import * as wasm from "../engine/core-wasm/vx_core_wasm";
import { runTool } from "./run";

// Echter WASM-Kern (übersetzt die Skripte), aus der Datei statt per URL geladen.
vi.mock("../engine/core", async () => {
  const w = await import("../engine/core-wasm/vx_core_wasm");
  const { readFileSync: read } = await import("node:fs");
  w.initSync({
    module: read(new URL("../engine/core-wasm/vx_core_wasm_bg.wasm", import.meta.url)),
  });
  return { loadCore: () => Promise.resolve(w), coreIfLoaded: () => w };
});

const SCRIPT = `
fn params() { [
  #{ name: "title", type: "text", value: "Hallo" },
  #{ name: "accent", type: "color", value: "#ff0000" },
  #{ name: "size", type: "number", value: 64, min: 10, max: 200 },
] }
fn frame(c) { text(c.p.title).size(c.p.size).color(c.p.accent).at(c.width / 2, c.height / 2) }
`;

async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await runTool(name, args);
  const text = r.content[0].type === "text" ? r.content[0].text : "";
  if (r.isError) throw new Error(text);
  return JSON.parse(text) as Record<string, unknown>;
}

const clips = () => selectRootSequence(useEditor.getState()).tracks.flatMap((t) => t.clips);

beforeEach(() => {
  useEditor.getState().replaceProject(createNewProject("T"));
  useUi.setState({ view: "editor", magnetic: true, linked: true });
});

describe("motion tools", () => {
  it("serves the API documentation", async () => {
    const r = await runTool("vx_motion_api", {});
    const text = r.content[0].type === "text" ? r.content[0].text : "";
    expect(text).toContain("fn frame(c)");
    expect(text).toContain("trim(");
  });

  it("adds a motion graphic with values and reports its settings", async () => {
    const r = await call("vx_add_motion", {
      script: SCRIPT,
      start: 1,
      duration: 3,
      values: { title: "Servus", accent: "#00ff00" },
    });
    expect(r).toMatchObject({ kind: "motion", start: 1, end: 4 });
    expect(r.settings).toEqual(["title", "accent", "size"]);
    const clip = clips().find((c) => c.id === r.id);
    expect(clip?.type === "generator" && clip.params.title.value).toBe("Servus");
    expect(clip?.type === "generator" && clip.params.accent.value).toEqual([0, 1, 0, 1]);
    expect(clip && clip.duration / SEC).toBe(3);
  });

  it("returns script errors with line numbers and inserts nothing", async () => {
    await expect(
      call("vx_add_motion", { script: "fn frame(c) {\n  rect(0, 0, 10\n}" }),
    ).rejects.toThrow(/line 3/);
    await expect(call("vx_add_motion", { script: SCRIPT, values: { nope: 1 } })).rejects.toThrow(
      /no setting "nope"/,
    );
    expect(clips()).toHaveLength(0);
  });

  it("updates values, animates settings and replaces the script", async () => {
    const { id } = await call("vx_add_motion", { script: SCRIPT });
    await call("vx_update_motion", { clipId: id, values: { size: 120 } });
    await call("vx_set_keyframes", {
      clipId: id,
      effect: "generator",
      param: "size",
      keyframes: [
        { time: 0, value: 20 },
        { time: 1, value: 120, easing: "easeOut" },
      ],
    });
    const clip = clips().find((c) => c.id === id);
    expect(clip?.type === "generator" && clip.params.size.keyframes?.length).toBe(2);
    await expect(
      call("vx_set_params", { clipId: id, effect: "generator", values: { size: "big" } }),
    ).rejects.toThrow(/expects a number/);
    await call("vx_update_motion", { clipId: id, script: "fn frame(c) { circle(10, 10, 5) }" });
    const after = clips().find((c) => c.id === id);
    expect(after?.type === "generator" && after.params.script.value).toContain("circle");
  });
});

describe("motion templates", () => {
  it("lists built-in templates with their settings and inserts one", async () => {
    const r = await runTool("vx_motion_templates", {});
    const list = JSON.parse(r.content[0].type === "text" ? r.content[0].text : "[]") as {
      id: string;
      source: string;
      settings: { name: string }[];
    }[];
    const counter = list.find((t) => t.id === "counter");
    expect(counter?.source).toBe("builtin");
    expect(counter?.settings.map((s) => s.name)).toContain("target");
    const added = await call("vx_add_motion", {
      template: "counter",
      values: { target: 500 },
    });
    expect(added).toMatchObject({ kind: "motion", start: 0, end: 5 });
    const clip = clips().find((c) => c.id === added.id);
    expect(clip?.type === "generator" && clip.params.target.value).toBe(500);
    await expect(call("vx_add_motion", { template: "nope" })).rejects.toThrow(/Unknown template/);
    await expect(call("vx_add_motion", {})).rejects.toThrow(/script/);
  });

  it("film kit templates describe themselves and declare their sounds", async () => {
    const r = await runTool("vx_motion_templates", {});
    const list = JSON.parse(r.content[0].type === "text" ? r.content[0].text : "[]") as {
      id: string;
      description?: string;
      sounds?: boolean;
    }[];
    for (const id of ["hook-marker", "struck-pills", "chat-prompt", "end-credits"]) {
      const tpl = list.find((t) => t.id === id);
      expect(tpl?.description, id).toBeTruthy();
      expect(tpl?.sounds, id).toBe(true);
    }
    expect(list.find((t) => t.id === "counter")?.sounds).toBeUndefined();
  });

  it("places a template's sounds relative to the clip start", async () => {
    const { MOTION_TEMPLATES } = await import("../editor/motion-templates");
    const { clipSoundCues } = await import("../editor/motion-sounds");
    const { id } = await call("vx_add_motion", {
      template: "struck-pills",
      start: 2,
      values: { items: "A | B", times: "0, 1", strike_delay: 0.5, answer_at: 2 },
    });
    const clip = clips().find((c) => c.id === id);
    if (!clip) throw new Error("clip");
    const cues = await clipSoundCues(selectRootSequence(useEditor.getState()), clip);
    expect(cues.map((c) => [c.at, c.sound])).toEqual([
      [2, "whoosh_s"],
      [2.5, "click"],
      [3, "whoosh_s"],
      [3.5, "click"],
      [4, "impact"],
    ]);
    expect(MOTION_TEMPLATES.find((t) => t.id === "struck-pills")?.script).toContain("fn vx_pill");
  });

  it("saves a clip as the user's own template", async () => {
    const { id } = await call("vx_add_motion", { script: SCRIPT, values: { title: "Eigen" } });
    const saved = await call("vx_save_motion_template", { clipId: id, name: "Mein Titel" });
    expect(saved.name).toBe("Mein Titel");
    const r = await runTool("vx_motion_templates", { withScript: true });
    const own = (
      JSON.parse(r.content[0].type === "text" ? r.content[0].text : "[]") as {
        source: string;
        script?: string;
      }[]
    ).filter((t) => t.source === "own");
    expect(own).toHaveLength(1);
    expect(own[0].script).toContain("fn frame");
  });
});

// Kontrolle: dieselbe WASM-Datei rendert das Skript (Vorschau-Weg).
describe("motion render via WASM", () => {
  it("renders only the covered area", () => {
    wasm.initSync({
      module: readFileSync(new URL("../engine/core-wasm/vx_core_wasm_bg.wasm", import.meta.url)),
    });
    const spec = { script: SCRIPT, time: 0, duration: 2, values: {} };
    const r = wasm.motionRender(JSON.stringify(spec), 1080, 1920, 1);
    expect(r.canvasWidth).toBe(1080);
    expect(r.width).toBeLessThan(600);
    expect(r.x).toBeGreaterThan(200);
    r.free();
  });
});
