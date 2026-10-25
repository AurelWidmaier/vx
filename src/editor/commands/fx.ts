import type { Clip, EffectInstance } from "@vx/shared-types";
import { newEffectInstance } from "../../engine/effects";
import type { EditCommand } from "../command";

/** Clip, der einen Bildeffekt tragen kann: Video oder Bild (kein Ton, kein Generator). */
export const canHoldImageEffect = (c: Clip) => c.type === "media" && c.stream === "video";

/** Bildeffekte eines Clips (`effects/fx.*`), in der Reihenfolge, in der sie angelegt wurden. */
export const imageEffectsOf = (c: Clip) => c.effects.filter((e) => e.effectId.startsWith("fx."));

/** Bildeffekt auf Clips legen (jeder Clip bekommt eine eigene Instanz mit Standardwerten). */
export function addClipEffect(
  sequenceId: string,
  clipIds: string[],
  effectId: string,
): EditCommand {
  return {
    labelKey: "commands.addClipEffect",
    apply(draft) {
      for (const track of draft.sequences[sequenceId]?.tracks ?? []) {
        if (track.locked) continue;
        for (const clip of track.clips) {
          if (clipIds.includes(clip.id) && canHoldImageEffect(clip)) {
            clip.effects.push(newEffectInstance(effectId));
          }
        }
      }
    },
  };
}

/**
 * Fertige Effekt-Instanz an einen Clip hängen (z. B. „Unkenntlich“ von Claude, dessen Kennung die
 * Antwort braucht). Gesperrte Spuren bleiben unberührt.
 */
export function addEffectInstance(
  sequenceId: string,
  clipId: string,
  instance: EffectInstance,
): EditCommand {
  return {
    labelKey: "commands.addClipEffect",
    apply(draft) {
      for (const track of draft.sequences[sequenceId]?.tracks ?? []) {
        if (track.locked) continue;
        const clip = track.clips.find((c) => c.id === clipId);
        if (clip && canHoldImageEffect(clip)) clip.effects.push(structuredClone(instance));
      }
    },
  };
}

/** Bildeffekt (Instanz) von einem Clip entfernen. */
export function removeClipEffect(
  sequenceId: string,
  clipId: string,
  instanceId: string,
): EditCommand {
  return {
    labelKey: "commands.removeClipEffect",
    apply(draft) {
      for (const track of draft.sequences[sequenceId]?.tracks ?? []) {
        if (track.locked) continue;
        const clip = track.clips.find((c) => c.id === clipId);
        if (!clip) continue;
        const i = clip.effects.findIndex((e) => e.id === instanceId);
        if (i >= 0) clip.effects.splice(i, 1);
      }
    },
  };
}
