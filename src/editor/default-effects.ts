import type { EffectInstance } from "@vx/shared-types";
import { newId } from "./new-project";

// Feste Basis-Effekte jedes Clips (Regel: auch Transform/Deckkraft/Lautstärke sind Param<T>).
// Sie stehen immer vorn in `effects` und lassen sich nicht entfernen. Die zugehörigen
// Effekt-Module (Manifest + Shader) entstehen mit der Render-Pipeline.

export function transformEffect(): EffectInstance {
  return {
    id: newId("e"),
    effectId: "core.transform",
    effectVersion: 1,
    enabled: true,
    params: {
      position: { value: [0, 0] },
      scale: { value: 1 },
      rotation: { value: 0 },
    },
  };
}

export function opacityEffect(): EffectInstance {
  return {
    id: newId("e"),
    effectId: "core.opacity",
    effectVersion: 1,
    enabled: true,
    params: { opacity: { value: 1 } },
  };
}

export function volumeEffect(): EffectInstance {
  return {
    id: newId("e"),
    effectId: "core.volume",
    effectVersion: 1,
    enabled: true,
    params: { gainDb: { value: 0 } },
  };
}
