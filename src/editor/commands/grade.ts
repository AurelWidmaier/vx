import type { Clip, EffectInstance, ParamValue, Sequence } from "@vx/shared-types";
import { EFFECT_MANIFESTS, newEffectInstance } from "../../engine/effects";
import type { EditCommand } from "../command";

/**
 * Grade-Ebenen (Farb-Workspace): jede Ebene ist eine Instanz von `core.grade` am Clip; ihre
 * Reihenfolge im Effekt-Stapel ist die Reihenfolge der Ebenen (`resolve::layer_effects` sortiert
 * stabil). So gelten Keyframes, Effekt-Migration, Kopieren und KI-Werkzeuge wie für jeden Effekt.
 */
export const GRADE_EFFECT = "core.grade";

/** Grade-Ebenen eines Clips in Stapel-Reihenfolge. */
export function gradeLayers(clip: Clip): EffectInstance[] {
  return clip.effects.filter((e) => e.effectId === GRADE_EFFECT);
}

/** Kann der Clip eine Farbkorrektur tragen? Videos/Bilder und Anpassungsclips. */
export function canHoldGrade(clip: Clip): boolean {
  return (
    (clip.type === "media" && clip.stream === "video") ||
    (clip.type === "generator" && clip.generatorId === "core.adjustment")
  );
}

function findClip(seq: Sequence | undefined, clipId: string): Clip | undefined {
  for (const track of seq?.tracks ?? []) {
    if (track.locked) continue;
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return clip;
  }
  return undefined;
}

/**
 * Neue Grade-Ebene hinter der letzten (bzw. als erste). `instanceId` fest, damit die UI sie gleich
 * auswählen kann. Ein Undo-Schritt.
 */
export function addGradeLayer(sequenceId: string, clipId: string, instanceId: string): EditCommand {
  return {
    labelKey: "commands.addGradeLayer",
    apply(draft) {
      const clip = findClip(draft.sequences[sequenceId], clipId);
      if (!clip || !canHoldGrade(clip)) return;
      const instance = newEffectInstance(GRADE_EFFECT);
      instance.id = instanceId;
      const last = clip.effects.map((e) => e.effectId).lastIndexOf(GRADE_EFFECT);
      clip.effects.splice(last < 0 ? clip.effects.length : last + 1, 0, instance);
    },
  };
}

export function removeGradeLayer(
  sequenceId: string,
  clipId: string,
  instanceId: string,
): EditCommand {
  return {
    labelKey: "commands.removeGradeLayer",
    apply(draft) {
      const clip = findClip(draft.sequences[sequenceId], clipId);
      if (!clip) return;
      const i = clip.effects.findIndex((e) => e.id === instanceId && e.effectId === GRADE_EFFECT);
      if (i >= 0) clip.effects.splice(i, 1);
    },
  };
}

/** Ebene um eine Stelle nach vorn (−1, früher in der Kette) bzw. hinten (+1) schieben. */
export function moveGradeLayer(
  sequenceId: string,
  clipId: string,
  instanceId: string,
  direction: -1 | 1,
): EditCommand {
  return {
    labelKey: "commands.moveGradeLayer",
    apply(draft) {
      const clip = findClip(draft.sequences[sequenceId], clipId);
      if (!clip) return;
      const slots = clip.effects
        .map((e, i) => (e.effectId === GRADE_EFFECT ? i : -1))
        .filter((i) => i >= 0);
      const k = slots.findIndex((i) => clip.effects[i].id === instanceId);
      const other = slots[k + direction];
      if (k < 0 || other === undefined) return;
      const a = slots[k];
      [clip.effects[a], clip.effects[other]] = [clip.effects[other], clip.effects[a]];
    },
  };
}

/**
 * Instanzen, die in der Effekt-Kette VOR `instanceId` laufen (gleiche Regel wie
 * `resolve::layer_effects`: Manifest-`order`, bei Gleichstand die Stapel-Reihenfolge). Die Pipetten
 * messen das Bild genau dort.
 */
export function chainBefore(clip: Clip, instanceId: string): string[] {
  const order = (e: EffectInstance) => EFFECT_MANIFESTS[e.effectId]?.order ?? Infinity;
  const index = clip.effects.findIndex((e) => e.id === instanceId);
  const target = clip.effects[index] as EffectInstance | undefined;
  if (!target) {
    // Ebene gibt es noch nicht (wird mit der ersten Änderung angelegt): sie käme ans Ende ihrer Stelle.
    const o = EFFECT_MANIFESTS[GRADE_EFFECT]?.order ?? Infinity;
    return clip.effects.filter((e) => order(e) <= o).map((e) => e.id);
  }
  return clip.effects
    .filter((e, i) => order(e) < order(target) || (order(e) === order(target) && i < index))
    .map((e) => e.id);
}

/** Werte einer Grade-Ebene, die vom Manifest-Standard abweichen (für „bearbeitet“). */
export function editedParams(effect: EffectInstance | undefined): string[] {
  const m = EFFECT_MANIFESTS[GRADE_EFFECT];
  if (!effect || !m) return [];
  return m.params
    .filter((p) => p.name !== "name" && p.name !== "process")
    .filter((p) => {
      const param = effect.params[p.name] as
        { value: ParamValue; keyframes?: unknown[] } | undefined;
      if (!param) return false;
      if ((param.keyframes?.length ?? 0) > 0) return true;
      return JSON.stringify(param.value) !== JSON.stringify(p.default);
    })
    .map((p) => p.name);
}

/** Trägt der Clip eine wirksame Farbkorrektur (Markierung im Clip-Raster)? */
export function isGraded(clip: Clip): boolean {
  return clip.effects.some((e) => {
    if (!e.enabled) return false;
    if (e.effectId === GRADE_EFFECT) return editedParams(e).length > 0;
    return (
      ["core.curves", "core.wheels", "core.hsl", "core.lut", "core.colorspace"].includes(
        e.effectId,
      ) &&
      Object.entries(e.params).some(([name, p]) => {
        const spec = EFFECT_MANIFESTS[e.effectId]?.params.find((s) => s.name === name);
        return spec !== undefined && JSON.stringify(p.value) !== JSON.stringify(spec.default);
      })
    );
  });
}
