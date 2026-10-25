import { describe, expect, it } from "vitest";
import { opacityEffect, transformEffect, volumeEffect } from "../editor/default-effects";
import { EFFECT_MANIFESTS, defaultParams, effectPasses, effectShader, paramSpec } from "./effects";

describe("effect manifests", () => {
  it("are found automatically, the same set as in Rust", () => {
    const ids = Object.keys(EFFECT_MANIFESTS);
    // Übergänge (gl-transitions) je mit fertigem Shader
    const transitions = ids.filter((id) => EFFECT_MANIFESTS[id].kind === "transition");
    expect(transitions.length).toBeGreaterThan(100);
    for (const id of transitions) expect(effectShader(id)).toContain("fn main");
    expect(ids.filter((id) => id.startsWith("core.")).sort()).toEqual([
      "core.adjust",
      "core.adjustment",
      "core.animation",
      "core.colorspace",
      "core.curves",
      "core.fx",
      "core.hsl",
      "core.lut",
      "core.mask",
      "core.motion",
      "core.opacity",
      "core.redact",
      "core.sticker",
      "core.style",
      "core.text",
      "core.transform",
      "core.volume",
      "core.wheels",
      "core.zoom",
    ]);
  });

  it("video effects bring their shader and passes", () => {
    expect(effectShader("core.adjust")).toContain("fn fs_adjust");
    expect(effectPasses("core.adjust")).toEqual(["fs_blur_h", "fs_blur_v", "fs_adjust"]);
    expect(effectShader("core.opacity")).toBeUndefined();
  });

  it("base effects keep their previous defaults (no change for existing projects)", () => {
    expect(transformEffect().params).toEqual({
      position: { value: [0, 0] },
      scale: { value: 1 },
      rotation: { value: 0 },
      // Version 2: getrennte Y-Größe, Spiegeln – Standard = keine Änderung am Bild
      scaleY: { value: 1 },
      uniformScale: { value: true },
      flipX: { value: false },
      flipY: { value: false },
      // Version 3: Zuschneiden
      cropLeft: { value: 0 },
      cropTop: { value: 0 },
      cropRight: { value: 0 },
      cropBottom: { value: 0 },
    });
    expect(opacityEffect().params).toEqual({ opacity: { value: 1 } });
    expect(volumeEffect().params).toEqual({
      gainDb: { value: 0 },
      fadeIn: { value: 0 },
      fadeOut: { value: 0 },
      keepPitch: { value: true },
      // Version 4: Lautstärke anpassen – aus, ungemessen
      normalize: { value: false },
      targetLufs: { value: -14 },
      measuredLufs: { value: -99 },
      measuredPeak: { value: -99 },
    });
    expect(transformEffect().effectVersion).toBe(3);
  });

  it("describes the parameters for the inspector", () => {
    expect(paramSpec("core.opacity", "opacity")).toMatchObject({
      displayScale: 100,
      unit: "%",
      control: "slider",
    });
    expect(paramSpec("core.transform", "rotation").control).toBe("dial");
    // Kopie: Ändern verändert das Manifest nicht
    const d = defaultParams("core.transform");
    (d.position.value as number[])[0] = 5;
    expect(defaultParams("core.transform").position.value).toEqual([0, 0]);
  });
});
