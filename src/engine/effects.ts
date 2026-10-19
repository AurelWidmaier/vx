import type { EffectInstance, EffectManifest, Param, ParamSpec } from "@vx/shared-types";
import { newId } from "../editor/new-project";

// Alle Effekt-Manifeste `effects/<id>/manifest.json` (gleiche Dateien wie in Rust, `vx_core::effects`).
// Ein neuer Ordner wird automatisch gefunden – kein Effektcode in UI oder Renderer (Regel 6).
const modules = import.meta.glob<EffectManifest>("../../effects/*/manifest.json", {
  eager: true,
  import: "default",
});

export const EFFECT_MANIFESTS: Readonly<Record<string, EffectManifest>> = Object.fromEntries(
  Object.values(modules).map((m) => [m.id, m]),
);

// WGSL der Video-Effekte (`effects/<id>/*.wgsl`) – dieselben Dateien bettet der Export ein.
const shaders = import.meta.glob<string>("../../effects/*/*.wgsl", {
  eager: true,
  query: "?raw",
  import: "default",
});

/** Shader eines Video-Effekts (Datei laut Manifest) bzw. `undefined`. */
export function effectShader(effectId: string): string | undefined {
  const file = EFFECT_MANIFESTS[effectId]?.shader;
  return file ? shaders[`../../effects/${effectId}/${file}`] : undefined;
}

/** Fragment-Einstiegspunkte der Pässe (wie `vx_core::effects::shader_passes`). */
export function effectPasses(effectId: string): string[] {
  return EFFECT_MANIFESTS[effectId]?.passes ?? ["fs_effect"];
}

export function effectManifest(effectId: string): EffectManifest {
  const m = EFFECT_MANIFESTS[effectId] as EffectManifest | undefined;
  if (!m) throw new Error(`Unbekannter Effekt "${effectId}"`);
  return m;
}

export function paramSpec(effectId: string, name: string): ParamSpec {
  const spec = effectManifest(effectId).params.find((p) => p.name === name);
  if (!spec) throw new Error(`Effekt "${effectId}" hat keinen Parameter "${name}"`);
  return spec;
}

/** Standardwerte (statisch) – Grundlage neuer Effekt-Instanzen und von „Zurücksetzen“. */
export function defaultParams(effectId: string): Record<string, Param> {
  return Object.fromEntries(
    effectManifest(effectId).params.map((p) => [p.name, { value: structuredClone(p.default) }]),
  );
}

/** Neue Instanz eines Effekts mit den Standardwerten des Manifests. */
export function newEffectInstance(effectId: string): EffectInstance {
  const m = effectManifest(effectId);
  return {
    id: newId("e"),
    effectId: m.id,
    effectVersion: m.version,
    enabled: true,
    params: defaultParams(effectId),
  };
}
