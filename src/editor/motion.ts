import type { Clip, ParamSpec, ParamValue } from "@vx/shared-types";
import { EFFECT_MANIFESTS } from "../engine/effects";

/**
 * Motion-Graphics-Clips (docs/PLAN-ki-schnitt.md, K4): Generator `core.motion` mit einem Rhai-Skript
 * (Parameter `script`); alle anderen Generator-Parameter sind Werte der Skript-Einstellungen.
 * Ausgeführt wird in `vx-motion` (Vorschau per WASM, Export nativ).
 */
export const MOTION_GENERATOR = "core.motion";
export const SCRIPT_PARAM = "script";

export const isMotionClip = (c: Clip) =>
  c.type === "generator" && c.generatorId === MOTION_GENERATOR;

/** Einstellung, die ein Skript in `params()` meldet (wie `vx_motion::ParamDecl`). */
export interface MotionParamDecl {
  name: string;
  kind: "number" | "color" | "text" | "bool" | "vec2" | "choice";
  default: ParamValue;
  label: string | null;
  min: number | null;
  max: number | null;
  step: number | null;
  options: string[];
}

export interface MotionScriptError {
  message: string;
  line: number;
  column: number;
}

export type MotionCompileResult =
  { ok: true; params: MotionParamDecl[] } | { ok: false; error: MotionScriptError };

/** WASM-Kern (nur die Funktion, die hier gebraucht wird – testbar ohne den ganzen Kern). */
export interface MotionCore {
  motionCompile(script: string): string;
}

export function compileMotion(core: MotionCore, script: string): MotionCompileResult {
  return JSON.parse(core.motionCompile(script)) as MotionCompileResult;
}

/** Startskript (Manifest): eine Bauchbinde mit Titel und Akzentfarbe. */
export function defaultMotionScript(): string {
  const v = EFFECT_MANIFESTS[MOTION_GENERATOR]?.params.find(
    (p) => p.name === SCRIPT_PARAM,
  )?.default;
  return typeof v === "string" ? v : "fn frame(c) { [] }";
}

/** Skript-Einstellung als Regler-Beschreibung (wie ein Manifest-Parameter). */
export function declToSpec(d: MotionParamDecl): ParamSpec {
  const label = d.label ?? d.name;
  const type = d.kind === "choice" ? "text" : d.kind;
  const animatable = d.kind === "number" || d.kind === "color" || d.kind === "vec2";
  return {
    name: d.name,
    label: { de: label, en: label },
    type,
    default: d.default,
    ...(d.min !== null ? { min: d.min } : {}),
    ...(d.max !== null ? { max: d.max } : {}),
    ...(d.step !== null ? { step: d.step } : {}),
    ...(d.kind === "number"
      ? { control: d.min !== null && d.max !== null ? "slider" : "field" }
      : d.kind === "vec2"
        ? { control: "vec2" }
        : {}),
    ...(d.kind === "choice"
      ? { options: d.options.map((o) => ({ value: o, label: { de: o, en: o } })) }
      : {}),
    keyframable: animatable,
  };
}
