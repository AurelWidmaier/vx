import type { EffectInstance, Param, ParamValue, Sequence } from "@vx/shared-types";
import type { EditCommand } from "../command";

function findEffect(seq: Sequence, clipId: string, effectId: string): EffectInstance | undefined {
  for (const track of seq.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return clip.effects.find((e) => e.effectId === effectId);
  }
  return undefined;
}

/** Hat der Parameter Keyframes? Dann gilt nicht der feste Wert (Bearbeitung über Keyframes, M4). */
export function isAnimated(effect: EffectInstance | undefined, param: string): boolean {
  return (effect?.params[param]?.keyframes?.length ?? 0) > 0;
}

/**
 * Setzt feste Werte von Effekt-Parametern eines Clips (z. B. `core.transform` → scale/position).
 * Mehrere Aufrufe mit gleichem `gesture` (Ziehen am Slider) ergeben EINEN Undo-Schritt; die
 * Geste endet mit `endGesture()`. Animierte Parameter bleiben unangetastet.
 */
export function setClipParams(
  sequenceId: string,
  clipId: string,
  effectId: string,
  values: Record<string, ParamValue>,
  gesture?: string,
): EditCommand {
  return {
    labelKey: "commands.setParam",
    mergeKey: gesture === undefined ? undefined : `param:${clipId}:${effectId}:${gesture}`,
    apply(draft) {
      const seq = draft.sequences[sequenceId];
      const effect = seq ? findEffect(seq, clipId, effectId) : undefined;
      if (!effect) return;
      for (const [name, value] of Object.entries(values)) {
        if (isAnimated(effect, name)) continue;
        const current: Param | undefined = effect.params[name];
        if (current && JSON.stringify(current.value) === JSON.stringify(value)) continue;
        effect.params[name] = { ...current, value };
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
