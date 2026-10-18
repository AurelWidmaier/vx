import type { EffectInstance } from "@vx/shared-types";
import { newEffectInstance } from "../engine/effects";

// Feste Basis-Effekte jedes Clips (Regel: auch Transform/Deckkraft/Lautstärke sind Param<T>).
// Sie stehen immer vorn in `effects` und lassen sich nicht entfernen. Parameter und Standardwerte
// kommen aus den Manifesten `effects/core.*/manifest.json`.

export const transformEffect = (): EffectInstance => newEffectInstance("core.transform");
export const opacityEffect = (): EffectInstance => newEffectInstance("core.opacity");
export const volumeEffect = (): EffectInstance => newEffectInstance("core.volume");
