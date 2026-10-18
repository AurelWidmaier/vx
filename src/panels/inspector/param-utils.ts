import type { EffectInstance, ParamSpec, ParamValue } from "@vx/shared-types";
import { paramSpec } from "../../engine/effects";

/** Beschriftung in der UI-Sprache. */
export function paramLabel(spec: ParamSpec, language: string): string {
  return language.startsWith("de") ? spec.label.de : spec.label.en;
}

/** Stehen die genannten Parameter auf dem Manifest-Standard? (Zurücksetzen-Knopf) */
export function isAtDefault(effectId: string, effect: EffectInstance | undefined, names: string[]) {
  return names.every((name) => {
    const spec = paramSpec(effectId, name);
    return (
      JSON.stringify(effect?.params[name]?.value ?? spec.default) === JSON.stringify(spec.default)
    );
  });
}

/** Standardwerte der genannten Parameter (für „Zurücksetzen“). */
export function defaultsOf(effectId: string, names: string[]): Record<string, ParamValue> {
  return Object.fromEntries(
    names.map((name) => [name, structuredClone(paramSpec(effectId, name).default)]),
  );
}
