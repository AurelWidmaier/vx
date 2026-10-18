import type { EffectInstance, Keyframe, Param, ParamValue, Sequence } from "@vx/shared-types";
import type { EditCommand } from "../command";

function findEffect(seq: Sequence, clipId: string, effectId: string): EffectInstance | undefined {
  for (const track of seq.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return clip.effects.find((e) => e.effectId === effectId);
  }
  return undefined;
}

/** Hat der Parameter Keyframes? Dann gilt nicht der feste Wert, sondern die Kurve. */
export function isAnimated(effect: EffectInstance | undefined, param: string): boolean {
  return (effect?.params[param]?.keyframes?.length ?? 0) > 0;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Keyframe bei `at` einfügen bzw. dessen Wert ersetzen (Easing eines vorhandenen bleibt). */
function upsertKeyframe(param: Param, at: number, value: ParamValue): boolean {
  const keyframes = param.keyframes ?? [];
  const existing = keyframes.find((k) => k.t === at);
  if (existing) {
    if (same(existing.v, value)) return false;
    existing.v = value;
  } else {
    keyframes.push({ t: at, v: value, interp: "linear" });
    keyframes.sort((a, b) => a.t - b.t);
  }
  param.keyframes = keyframes;
  return true;
}

/**
 * Setzt Werte von Effekt-Parametern eines Clips (z. B. `core.transform` → scale/position).
 * Feste Parameter bekommen den Wert; animierte bekommen ihn als Keyframe bei `at` (Clip-
 * Inhaltszeit des Abspielkopfs) – ohne `at` bleiben sie unangetastet. Mehrere Aufrufe mit gleichem
 * `gesture` (Ziehen am Slider) ergeben EINEN Undo-Schritt; die Geste endet mit `endGesture()`.
 */
export function setClipParams(
  sequenceId: string,
  clipId: string,
  effectId: string,
  values: Record<string, ParamValue>,
  gesture?: string,
  at?: number,
): EditCommand {
  return {
    labelKey: "commands.setParam",
    mergeKey: gesture === undefined ? undefined : `param:${clipId}:${effectId}:${gesture}`,
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      const effect = seq ? findEffect(seq, clipId, effectId) : undefined;
      if (!effect) return;
      for (const [name, value] of Object.entries(values)) {
        const current: Param | undefined = effect.params[name];
        if (isAnimated(effect, name)) {
          if (current && at !== undefined) upsertKeyframe(current, at, value);
          continue;
        }
        if (current && same(current.value, value)) continue;
        effect.params[name] = { ...current, value };
      }
    },
  };
}

/** Keyframe-Zeiten (Clip-Inhaltszeit) der Parameter, sortiert und ohne Doppelte. */
export function keyframeTimes(effect: EffectInstance | undefined, names: string[]): number[] {
  const times = names.flatMap((n) => effect?.params[n]?.keyframes?.map((k) => k.t) ?? []);
  return [...new Set(times)].sort((a, b) => a - b);
}

/** Hat einer der Parameter einen Keyframe genau bei `at`? */
export function hasKeyframeAt(effect: EffectInstance | undefined, names: string[], at: number) {
  return names.some((n) => effect?.params[n]?.keyframes?.some((k) => k.t === at) ?? false);
}

/**
 * Raute ‹◇›: Liegt bei `at` ein Keyframe eines der Parameter, werden die Keyframes dort entfernt;
 * sonst bekommt jeder Parameter einen Keyframe mit seinem aktuellen Wert (`current`, am Kopf
 * ausgewertet). Entfällt der letzte Keyframe, wird sein Wert zum festen Wert.
 */
export function toggleKeyframes(
  sequenceId: string,
  clipId: string,
  effectId: string,
  current: Record<string, ParamValue>,
  at: number,
): EditCommand {
  return {
    labelKey: "commands.keyframe",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      const effect = seq ? findEffect(seq, clipId, effectId) : undefined;
      if (!effect) return;
      const names = Object.keys(current);
      if (hasKeyframeAt(effect, names, at)) {
        for (const name of names) {
          const param = effect.params[name] as Param | undefined;
          const keyframes = param?.keyframes;
          if (!param || !keyframes) continue;
          const gone = keyframes.find((k) => k.t === at);
          param.keyframes = keyframes.filter((k) => k.t !== at);
          if (param.keyframes.length === 0) {
            delete param.keyframes;
            if (gone) param.value = gone.v;
          }
        }
      } else {
        for (const [name, value] of Object.entries(current)) {
          const param = (effect.params[name] ??= { value });
          upsertKeyframe(param, at, value);
        }
      }
    },
  };
}

/** Kurven zwischen zwei Keyframes (gilt ab dem Keyframe bis zum nächsten). */
export type EasingPreset = "linear" | "easeIn" | "easeOut" | "easeInOut" | "hold";

export const EASING_PRESETS: readonly EasingPreset[] = [
  "linear",
  "easeIn",
  "easeOut",
  "easeInOut",
  "hold",
];

const BEZIER: Partial<Record<EasingPreset, [number, number, number, number]>> = {
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.42, 0, 0.58, 1],
};

/** Welches Preset hat dieser Keyframe? (für den Haken im Menü) */
export function easingOf(k: Keyframe<ParamValue>): EasingPreset | null {
  if (k.interp === "linear" || k.interp === "hold") return k.interp;
  const found = (Object.keys(BEZIER) as EasingPreset[]).find((p) => same(BEZIER[p], k.ease));
  return found ?? null;
}

export function setKeyframeEasing(
  sequenceId: string,
  clipId: string,
  effectId: string,
  names: string[],
  at: number,
  preset: EasingPreset,
): EditCommand {
  return {
    labelKey: "commands.keyframeEasing",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      const effect = seq ? findEffect(seq, clipId, effectId) : undefined;
      if (!effect) return;
      for (const name of names) {
        const k = effect.params[name]?.keyframes?.find((x) => x.t === at);
        if (!k || easingOf(k) === preset) continue;
        const bezier = BEZIER[preset];
        if (bezier) {
          k.interp = "bezier";
          k.ease = [...bezier];
        } else {
          k.interp = preset === "hold" ? "hold" : "linear";
          delete k.ease;
        }
      }
    },
  };
}

/** Effekt eines Clips ein-/ausschalten (Checkbox im Abschnittskopf, z. B. „Mischung“). */
export function setEffectEnabled(
  sequenceId: string,
  clipId: string,
  effectId: string,
  enabled: boolean,
): EditCommand {
  return {
    labelKey: "commands.toggleEffect",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      const effect = seq ? findEffect(seq, clipId, effectId) : undefined;
      if (effect && effect.enabled !== enabled) effect.enabled = enabled;
    },
  };
}
