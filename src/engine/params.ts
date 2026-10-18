import type { Param, ParamValue } from "@vx/shared-types";
import type { Core } from "./core";

/**
 * Wert eines Parameters zur Clip-Inhaltszeit `at` – über vx-core (WASM), also dieselbe Keyframe-
 * Auswertung wie Vorschau und Export. Ohne Keyframes gilt der feste Wert. Solange der Kern lädt (oder
 * der Kopf außerhalb des Clips steht), zeigt ein animierter Parameter seinen ersten Keyframe.
 */
export function evaluateParam(
  core: Core | null,
  param: Param | undefined,
  fallback: ParamValue,
  at: number | null,
): ParamValue {
  if (!param) return fallback;
  const keyframes = param.keyframes;
  if (!keyframes || keyframes.length === 0) return param.value;
  if (at === null || !core) return keyframes[0].v;
  return JSON.parse(core.evaluateParam(JSON.stringify(param), at)) as ParamValue;
}
