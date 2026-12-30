/// <reference types="node" />
// Node-Typen nur hier: der Test liest die .wasm-Datei direkt von der Platte.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  createNewProject,
  DEFAULT_SETTINGS,
  SCHEMA_VERSION,
  SIZE_PRESETS,
} from "../editor/new-project";
import {
  clipGainCurve,
  evaluateParam,
  initSync,
  frameAt,
  loadProject,
  schemaVersion,
  snapToFrame,
  timecodeAt,
  validateProject,
} from "./core-wasm/vx_core_wasm";

const FLICKS = 705_600_000;

// Im Test direkt aus der Datei laden; in der App lädt Vite das Modul per URL.
beforeAll(() => {
  initSync({ module: readFileSync(new URL("./core-wasm/vx_core_wasm_bg.wasm", import.meta.url)) });
});

describe("vx-core via WASM", () => {
  it("uses the same schema version as Rust", () => {
    expect(schemaVersion()).toBe(SCHEMA_VERSION); // Rust und TS kennen dieselbe Version
  });

  it("computes frames and timecodes exactly like the native core", () => {
    expect(frameAt(3600 * FLICKS, 30000, 1001)).toBe(107_892);
    expect(timecodeAt(3600 * FLICKS, 30000, 1001, true)).toBe("01:00:00;00");
    expect(timecodeAt(2 * FLICKS, 30, 1, false)).toBe("00:00:02:00");
    expect(snapToFrame(FLICKS / 30 + 1, 30, 1)).toBe(FLICKS / 30);
  });

  it("rejects non-integer flick values instead of rounding silently", () => {
    expect(() => frameAt(1.5, 30, 1)).toThrow();
  });

  it("loads, migrates and validates project files", () => {
    const v0 = readFileSync(
      new URL("../../crates/vx-core/fixtures/example-project-v0.json", import.meta.url),
      "utf8",
    );
    const project = JSON.parse(loadProject(v0)) as { schemaVersion: number; format: string };
    expect(project.schemaVersion).toBe(SCHEMA_VERSION);
    expect(project.format).toBe("vx-project");
    expect(() => loadProject('{"hello":"world"}')).toThrow();
  });

  it("accepts a freshly created project as valid", () => {
    expect(validateProject(JSON.stringify(createNewProject("Neu")))).toEqual([]);
    for (const { size } of SIZE_PRESETS) {
      const project = createNewProject("Neu", { ...DEFAULT_SETTINGS, ...size });
      expect(validateProject(JSON.stringify(project))).toEqual([]);
    }
  });

  it("reports invariant violations", () => {
    const project = createNewProject("Neu");
    project.sequences[project.rootSequenceId].format.width = 1081;
    expect(validateProject(JSON.stringify(project))).toHaveLength(1);
  });

  it("evaluates keyframed parameters exactly like resolve() (linear, bezier, hold)", () => {
    const param = (interp: string, ease?: number[]) =>
      JSON.stringify({
        value: 0,
        keyframes: [
          { t: 0, v: 0, interp, ...(ease ? { ease } : {}) },
          { t: 1000, v: 10, interp: "linear" },
        ],
      });
    const at = (json: string, t: number) => JSON.parse(evaluateParam(json, t)) as number;
    expect(at(param("linear"), 500)).toBeCloseTo(5);
    expect(at(param("hold"), 999)).toBe(0);
    expect(at(param("bezier", [0.42, 0, 1, 1]), 500)).toBeLessThan(5); // sanfter Einstieg
    expect(at(param("linear"), -100)).toBe(0); // vor dem ersten Keyframe
    expect(at(param("linear"), 5000)).toBe(10); // nach dem letzten
    expect(JSON.parse(evaluateParam(JSON.stringify({ value: [1, 2] }), 0))).toEqual([1, 2]);
  });

  it("computes the clip gain curve like the export (volume and fades)", () => {
    const sec = 705_600_000;
    const clip = {
      id: "a",
      start: 0,
      duration: 4 * sec,
      enabled: true,
      effects: [
        {
          id: "e",
          effectId: "core.volume",
          effectVersion: 2,
          enabled: true,
          params: { gainDb: { value: -6 }, fadeIn: { value: 2 }, fadeOut: { value: 0 } },
        },
      ],
      markers: [],
      mediaId: "m",
      stream: "audio",
      sourceIn: 0,
      timeMap: { kind: "constant", speed: 1 },
    };
    const curve = Array.from(clipGainCurve(JSON.stringify(clip), 0, sec, 4));
    expect(curve[0]).toBe(0); // Einblenden beginnt bei 0
    expect(curve[1]).toBeCloseTo(Math.pow(10, -6 / 20) * Math.sin(Math.PI / 4), 5);
    expect(curve[3]).toBeCloseTo(Math.pow(10, -6 / 20), 5);
  });
});
