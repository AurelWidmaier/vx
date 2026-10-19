/// <reference types="node" />
// Die Geometrie selbst ist in Rust getestet (vx-core::geometry); hier prüfen wir, dass die
// Vorschau über WASM exakt dieselben Werte bekommt.
import type { VideoLayer } from "@vx/shared-types";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { initSync, layerQuad } from "./core-wasm/vx_core_wasm";

beforeAll(() => {
  initSync({ module: readFileSync(new URL("./core-wasm/vx_core_wasm_bg.wasm", import.meta.url)) });
});

const layer = (sourceRotation: number): VideoLayer => ({
  clipId: "c",
  mediaId: "m",
  kind: "video",
  sourceTime: 0,
  sourceRotation,
  transform: {
    position: [0, 0],
    scale: [1, 1],
    rotation: 0,
    flip: [false, false],
    crop: [0, 0, 0, 0],
  },
  opacity: 1,
  effects: [],
});

const rounded = (q: Float32Array) => Array.from(q).map((v) => Math.round(v * 1000) / 1000);

describe("layer geometry via WASM", () => {
  it("letterboxes 16:9 into 9:16", () => {
    const q = rounded(layerQuad(JSON.stringify(layer(0)), 1920, 1080, 1080, 1920, false));
    expect(q.slice(0, 4)).toEqual([-1, 0.316, 0, 0]);
  });

  it("rotates phone video unless the source is pre-rotated (proxy)", () => {
    const meta = rounded(layerQuad(JSON.stringify(layer(90)), 1920, 1080, 1080, 1920, false));
    expect(meta.slice(0, 4)).toEqual([-1, 1, 0, 1]);
    const proxy = rounded(layerQuad(JSON.stringify(layer(90)), 1080, 1920, 1080, 1920, true));
    expect(proxy.slice(0, 4)).toEqual([-1, 1, 0, 0]);
  });
});
