import { EFFECT_MANIFESTS, findEffectByRef, newEffectInstance } from "../../engine/effects";
import type { Clip, EffectInstance, Keyframe, Param, ParamValue, Sequence } from "@vx/shared-types";
import type { EditCommand } from "../command";

/**
 * Effekt eines Clips (`effectId` = Bezug, siehe `effectRef`). Video-Effekte (z. B. „Anpassen“) hängen
 * nicht von Anfang an am Clip: die erste Änderung legt sie mit Standardwerten an (`create`) – nie bei
 * einem Bezug auf eine bestimmte Instanz (Maske).
 */
/**
 * Grund-Effekte, die erst mit der ersten Änderung entstehen. Alle anderen (Transform, Deckkraft,
 * Lautstärke) hat ein Clip von Anfang an oder bewusst nicht (z. B. kein Ton an Bildern).
 */
const LAZY_BASE = new Set(["core.style"]);

function findEffect(
  seq: Sequence,
  clipId: string,
  effectId: string,
  create = true,
): EffectInstance | undefined {
  for (const track of seq.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (!clip) continue;
    const found = findEffectByRef(clip.effects, effectId);
    const kind = EFFECT_MANIFESTS[effectId]?.kind;
    const creatable = kind === "video-effect" || kind === "animation" || LAZY_BASE.has(effectId);
    if (found || !create || !creatable) return found;
    clip.effects.push(newEffectInstance(effectId));
    return clip.effects[clip.effects.length - 1];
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

/**
 * Parameter eines Generator-Clips (z. B. Text) setzen; animierte bekommen einen Keyframe bei `at`.
 * `gesture`: Tippen/Ziehen = ein Undo-Schritt (wie `setClipParams`).
 */
export function setGeneratorParams(
  sequenceId: string,
  clipId: string,
  values: Record<string, ParamValue>,
  gesture?: string,
  at?: number,
): EditCommand {
  return {
    labelKey: "commands.setParam",
    mergeKey: gesture === undefined ? undefined : `gen:${clipId}:${gesture}`,
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      for (const track of seq?.tracks ?? []) {
        if (track.locked) continue;
        const clip = track.clips.find((c) => c.id === clipId);
        if (!clip || clip.type !== "generator") continue;
        for (const [name, value] of Object.entries(values)) {
          const current = clip.params[name] as Param | undefined;
          if ((current?.keyframes?.length ?? 0) > 0) {
            if (current && at !== undefined) upsertKeyframe(current, at, value);
            continue;
          }
          if (current && same(current.value, value)) continue;
          clip.params[name] = { ...current, value };
        }
      }
    },
  };
}

/**
 * Werte eines Video-Effekts auf mehreren Clips setzen (legt ihn bei Bedarf an), ein Undo-Schritt –
 * z. B. derselbe Eingangsfarbraum für alle gewählten Clips einer Kamera.
 */
export function setClipsParams(
  sequenceId: string,
  clipIds: string[],
  effectId: string,
  values: Record<string, ParamValue>,
): EditCommand {
  return {
    labelKey: "commands.setParam",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      for (const id of clipIds) {
        if (seq.tracks.some((t) => t.locked && t.clips.some((c) => c.id === id))) continue;
        const effect = findEffect(seq, id, effectId);
        if (!effect) continue;
        for (const [name, value] of Object.entries(values)) {
          if (isAnimated(effect, name)) continue;
          effect.params[name] = { ...effect.params[name], value };
        }
      }
    },
  };
}

/**
 * LUT auf mehrere Clips legen (Asset-Browser → Filter): legt `core.lut` bei Bedarf an, schaltet ihn
 * ein und setzt die Datei; die Intensität bleibt. Ein Undo-Schritt.
 */
export function setClipsLut(sequenceId: string, clipIds: string[], lut: string): EditCommand {
  return {
    labelKey: "commands.applyLut",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      for (const id of clipIds) {
        if (seq.tracks.some((t) => t.locked && t.clips.some((c) => c.id === id))) continue;
        const effect = findEffect(seq, id, "core.lut");
        if (!effect) continue;
        effect.enabled = true;
        effect.params.lut = { ...effect.params.lut, value: lut };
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

/**
 * GSAP-Namen (`power3.out`, `expo.inOut`, `back.out(1.7)` …) als cubic-bezier – Keyframes kennen nur
 * Bezier-Kurven. Näherungen nach easings.net (power1 = quad … power4 = quint, wie GSAP); `back` mit
 * eigenem Überschwingen skaliert die Ausschläge der Standardkurve (1,70158). Elastic, Bounce und
 * Steps lassen sich nicht als eine Kurve schreiben → `null`. Skripte rechnen GSAP exakt
 * (`vx_motion::ease::gsap`).
 */
const GSAP_BEZIER: Record<
  string,
  Record<"in" | "out" | "inOut", [number, number, number, number]>
> = {
  power1: { in: [0.11, 0, 0.5, 0], out: [0.5, 1, 0.89, 1], inOut: [0.45, 0, 0.55, 1] },
  power2: { in: [0.32, 0, 0.67, 0], out: [0.33, 1, 0.68, 1], inOut: [0.65, 0, 0.35, 1] },
  power3: { in: [0.5, 0, 0.75, 0], out: [0.25, 1, 0.5, 1], inOut: [0.76, 0, 0.24, 1] },
  power4: { in: [0.64, 0, 0.78, 0], out: [0.22, 1, 0.36, 1], inOut: [0.83, 0, 0.17, 1] },
  sine: { in: [0.12, 0, 0.39, 0], out: [0.61, 1, 0.88, 1], inOut: [0.37, 0, 0.63, 1] },
  expo: { in: [0.7, 0, 0.84, 0], out: [0.16, 1, 0.3, 1], inOut: [0.87, 0, 0.13, 1] },
  circ: { in: [0.55, 0, 1, 0.45], out: [0, 0.55, 0.45, 1], inOut: [0.85, 0, 0.15, 1] },
  back: { in: [0.36, 0, 0.66, -0.56], out: [0.34, 1.56, 0.64, 1], inOut: [0.68, -0.6, 0.32, 1.6] },
};
const GSAP_ALIAS: Record<string, string> = {
  quad: "power1",
  cubic: "power2",
  quart: "power3",
  quint: "power4",
  strong: "power4",
};

/** `"linear"` für none/linear, Bezier für darstellbare Kurven, sonst `null` (auch unbekannt). */
export function gsapEasing(name: string): "linear" | [number, number, number, number] | null {
  const m = /^\s*([A-Za-z0-9]+)(?:\.(in|out|inOut))?\s*(?:\(\s*([-\d.]+)?\s*\))?\s*$/.exec(name);
  if (!m) return null;
  const family = m[1].toLowerCase();
  if (family === "none" || family === "linear" || family === "power0") return "linear";
  const curves = GSAP_BEZIER[GSAP_ALIAS[family] ?? family] as
    (typeof GSAP_BEZIER)[string] | undefined;
  if (!curves) return null;
  const dir = (m[2] ?? "out") as "in" | "out" | "inOut";
  const bezier: [number, number, number, number] = [...curves[dir]];
  if (family === "back" && m[3] !== undefined) {
    const k = Number(m[3]) / 1.70158;
    if (!Number.isFinite(k)) return null;
    // Nur die Ausschläge über 0…1 hinaus wachsen mit dem Überschwingen.
    bezier[1] = bezier[1] < 0 ? bezier[1] * k : bezier[1] > 1 ? 1 + (bezier[1] - 1) * k : bezier[1];
    bezier[3] = bezier[3] < 0 ? bezier[3] * k : bezier[3] > 1 ? 1 + (bezier[3] - 1) * k : bezier[3];
  }
  return bezier;
}

/** Welches Preset hat dieser Keyframe? (für den Haken im Menü) */
export function easingOf(k: Keyframe<ParamValue>): EasingPreset | null {
  if (k.interp === "linear" || k.interp === "hold") return k.interp;
  const found = (Object.keys(BEZIER) as EasingPreset[]).find((p) => same(BEZIER[p], k.ease));
  return found ?? null;
}

function applyEasing(k: Keyframe<ParamValue>, preset: EasingPreset): void {
  if (easingOf(k) === preset) return;
  const bezier = BEZIER[preset];
  if (bezier) {
    k.interp = "bezier";
    k.ease = [...bezier];
  } else {
    k.interp = preset === "hold" ? "hold" : "linear";
    delete k.ease;
  }
}

/** Easing als Preset oder eigene Bezier-Kurve (x1, y1, x2, y2 wie CSS cubic-bezier). */
export type EasingSpec = EasingPreset | [number, number, number, number];

/** Neuer Keyframe mit Easing (gilt ab ihm bis zum nächsten). */
export function makeKeyframe(t: number, v: ParamValue, easing: EasingSpec): Keyframe<ParamValue> {
  if (Array.isArray(easing)) return { t, v, interp: "bezier", ease: [...easing] };
  const k: Keyframe<ParamValue> = { t, v, interp: "linear" };
  applyEasing(k, easing);
  return k;
}

/**
 * Ersetzt alle Keyframes eines Parameters (Effekt-Bezug oder `generator` = Parameter des
 * Generator-Clips). Leere Liste = nicht mehr animiert, fester Wert `value` (sonst bleibt der alte).
 * Zeiten in Clip-Inhaltszeit (wie `Keyframe.t`).
 */
export function setParamKeyframes(
  sequenceId: string,
  clipId: string,
  effect: string,
  name: string,
  keyframes: Keyframe<ParamValue>[],
  value?: ParamValue,
): EditCommand {
  return {
    labelKey: "commands.setKeyframes",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      let params: Record<string, Param> | undefined;
      if (effect === "generator") {
        const clip = seq.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
        if (clip?.type === "generator") params = clip.params;
      } else {
        params = findEffect(seq, clipId, effect)?.params;
      }
      const param = params?.[name];
      if (!params || !param) return;
      const sorted = [...keyframes].sort((a, b) => a.t - b.t);
      if (sorted.length === 0) {
        if (param.keyframes === undefined && (value === undefined || same(value, param.value)))
          return;
        params[name] = { value: value ?? param.value };
        return;
      }
      if (same(param.keyframes, sorted)) return;
      // Der feste Wert bleibt der Ausgangspunkt, falls die Keyframes später entfernt werden.
      params[name] = { value: value ?? param.value, keyframes: sorted };
    },
  };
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
        if (k) applyEasing(k, preset);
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

/**
 * Alle Keyframe-Zeiten (Clip-Inhaltszeit) eines Clips über alle Effekte und Parameter – für die
 * Rauten auf dem Clip in der Timeline. `partners`: z. B. eingebetteter Ton (gleiche Inhaltszeit).
 */
export function clipKeyframeTimes(clip: Clip, partners: readonly Clip[] = []): number[] {
  const times = [clip, ...partners].flatMap((c) =>
    c.effects.flatMap((e) => keyframeTimes(e, Object.keys(e.params))),
  );
  return [...new Set(times)].sort((a, b) => a - b);
}

/** Clip und sein eingebetteter Ton (gleiche Inhaltszeit) – Keyframe-Aktionen auf dem Clip gelten für beide. */
function clipWithEmbedded(seq: Sequence, clipId: string): Clip[] {
  const all = seq.tracks.filter((t) => !t.locked).flatMap((t) => t.clips);
  const clip = all.find((c) => c.id === clipId);
  if (!clip) return [];
  const partners = all.filter(
    (c) =>
      c.id !== clip.id &&
      c.type === "media" &&
      c.embedded === true &&
      clip.linkGroup !== undefined &&
      c.linkGroup === clip.linkGroup,
  );
  return [clip, ...partners];
}

/** Alle Parameter eines Clips (inkl. eingebettetem Ton) mit Keyframe bei `t`. */
function paramsWithKeyframeAt(seq: Sequence, clipId: string, t: number): Param[] {
  return clipWithEmbedded(seq, clipId).flatMap((c) =>
    c.effects.flatMap((e) =>
      Object.values(e.params).filter((p) => p.keyframes?.some((k) => k.t === t)),
    ),
  );
}

/**
 * Keyframes eines Zeitpunkts auf dem Clip verschieben (Ziehen der Raute). Liegt am Ziel schon ein
 * Keyframe desselben Parameters, ersetzt der verschobene ihn. `gesture`: ein Ziehen = ein Schritt.
 */
export function moveClipKeyframes(
  sequenceId: string,
  clipId: string,
  from: number,
  to: number,
  gesture?: string,
): EditCommand {
  return {
    labelKey: "commands.moveKeyframe",
    mergeKey: gesture === undefined ? undefined : `kfmove:${clipId}:${gesture}`,
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq || from === to) return;
      for (const param of paramsWithKeyframeAt(seq, clipId, from)) {
        const keyframes = (param.keyframes ?? []).filter((k) => k.t !== to);
        const moved = keyframes.find((k) => k.t === from);
        if (moved) moved.t = to;
        param.keyframes = keyframes.sort((a, b) => a.t - b.t);
      }
    },
  };
}

/** Keyframes eines Zeitpunkts auf dem Clip löschen; der letzte hinterlässt seinen Wert. */
export function deleteClipKeyframes(sequenceId: string, clipId: string, t: number): EditCommand {
  return {
    labelKey: "commands.deleteKeyframe",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      for (const param of paramsWithKeyframeAt(seq, clipId, t)) {
        const gone = param.keyframes?.find((k) => k.t === t);
        param.keyframes = param.keyframes?.filter((k) => k.t !== t);
        if (param.keyframes?.length === 0) {
          delete param.keyframes;
          if (gone) param.value = gone.v;
        }
      }
    },
  };
}

/** Kurve für alle Keyframes eines Zeitpunkts auf dem Clip. */
export function setClipKeyframeEasing(
  sequenceId: string,
  clipId: string,
  t: number,
  preset: EasingPreset,
): EditCommand {
  return {
    labelKey: "commands.keyframeEasing",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      for (const param of paramsWithKeyframeAt(seq, clipId, t)) {
        const k = param.keyframes?.find((x) => x.t === t);
        if (k) applyEasing(k, preset);
      }
    },
  };
}

/** Kurve des ersten Keyframes bei `t` auf dem Clip (Haken im Menü). */
export function clipEasingAt(seq: Sequence, clipId: string, t: number): EasingPreset | null {
  const k = paramsWithKeyframeAt(seq, clipId, t)[0]?.keyframes?.find((x) => x.t === t);
  return k ? easingOf(k) : null;
}

/** Keyframes hinzufügen: je Clip, Inhaltszeit und Effekt die aktuellen Werte (Umschalt+Alt+K). */
export function addClipKeyframes(
  sequenceId: string,
  entries: {
    clipId: string;
    at: number;
    values: Record<string, Record<string, ParamValue>>;
  }[],
): EditCommand {
  return {
    labelKey: "commands.keyframe",
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      if (!seq) return;
      for (const { clipId, at, values } of entries) {
        for (const [effectId, params] of Object.entries(values)) {
          const effect = findEffect(seq, clipId, effectId);
          if (!effect) continue;
          for (const [name, value] of Object.entries(params)) {
            upsertKeyframe((effect.params[name] ??= { value }), at, value);
          }
        }
      }
    },
  };
}
