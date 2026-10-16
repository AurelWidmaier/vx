import type { VideoLayer } from "@vx/shared-types";
import { describe, expect, it } from "vitest";
import { layerQuad } from "./compositor";

function layer(overrides: Partial<VideoLayer> = {}): VideoLayer {
  return {
    clipId: "c",
    mediaId: "m",
    kind: "video",
    sourceTime: 0,
    sourceRotation: 0,
    transform: { position: [0, 0], scale: 1, rotation: 0 },
    opacity: 1,
    ...overrides,
  };
}

/** [x, y, u, v] der vier Ecken (oben links, unten links, oben rechts, unten rechts). */
const corners = (q: Float32Array) =>
  [0, 1, 2, 3].map((i) =>
    Array.from(q.slice(i * 4, i * 4 + 4)).map((n) => Math.round(n * 1000) / 1000),
  );

describe("layerQuad", () => {
  it("letterboxes a 16:9 source into a 9:16 sequence", () => {
    const q = corners(layerQuad(layer(), 1920, 1080, 1080, 1920));
    // volle Breite, Höhe 1080 * (1080/1920) = 607.5 von 1920 → ±0.316 in NDC
    expect(q[0]).toEqual([-1, 0.316, 0, 0]);
    expect(q[3]).toEqual([1, -0.316, 1, 1]);
  });

  it("fills a 9:16 sequence with a portrait phone video stored landscape + rotation 90", () => {
    const q = corners(layerQuad(layer({ sourceRotation: 90 }), 1920, 1080, 1080, 1920));
    expect(q[0].slice(0, 2)).toEqual([-1, 1]);
    expect(q[3].slice(0, 2)).toEqual([1, -1]);
    // oben links in der Anzeige = unten links der gespeicherten Quelle
    expect(q[0].slice(2)).toEqual([0, 1]);
    expect(q[2].slice(2)).toEqual([0, 0]);
  });

  it("applies scale and position in sequence pixels", () => {
    const q = corners(
      layerQuad(
        layer({ transform: { position: [540, 0], scale: 0.5, rotation: 0 } }),
        1080,
        1920,
        1080,
        1920,
      ),
    );
    // halbe Größe, um eine halbe Bildbreite nach rechts → von 0.5 bis 1.5
    expect(q[0].slice(0, 2)).toEqual([0.5, 0.5]);
    expect(q[3].slice(0, 2)).toEqual([1.5, -0.5]);
  });

  it("rotates clockwise", () => {
    const q = corners(
      layerQuad(
        layer({ transform: { position: [0, 0], scale: 1, rotation: 90 } }),
        1000,
        1000,
        1000,
        1000,
      ),
    );
    // oben links (-1, +1 in NDC) wandert im Uhrzeigersinn nach oben rechts (+1, +1)
    expect(q[0].slice(0, 2)).toEqual([1, 1]);
  });
});
