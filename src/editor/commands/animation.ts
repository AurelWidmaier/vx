import type { AnimationKind, Clip, Sequence } from "@vx/shared-types";
import { newEffectInstance } from "../../engine/effects";
import type { EditCommand } from "../command";

export const ANIMATION_EFFECT = "core.animation";

/** Vorlage einer Art am Clip ("" = keine). */
export function clipAnimation(clip: Clip, kind: AnimationKind): string {
  const e = clip.effects.find((x) => x.effectId === ANIMATION_EFFECT);
  const v = e?.params[kind]?.value;
  return typeof v === "string" ? v : "";
}

/**
 * Animation einer Art setzen (Vorlage oder "" = keine). Wie in gängigen Editoren schließen sich
 * Kombi und Ein/Aus aus: eine Kombi entfernt Ein und Aus, Ein oder Aus entfernt die Kombi.
 * Gilt für alle `clipIds` (z. B. mehrere gewählte Clips), ein Undo-Schritt.
 */
export function setAnimation(
  sequenceId: string,
  clipIds: readonly string[],
  kind: AnimationKind,
  presetId: string,
): EditCommand {
  return {
    labelKey: "commands.setAnimation",
    apply(draft) {
      const seq = draft.sequences[sequenceId] as Sequence | undefined;
      if (!seq) return;
      for (const track of seq.tracks) {
        if (track.locked || track.kind !== "video") continue;
        for (const clip of track.clips) {
          if (!clipIds.includes(clip.id)) continue;
          let e = clip.effects.find((x) => x.effectId === ANIMATION_EFFECT);
          if (!e) {
            if (!presetId) continue;
            e = newEffectInstance(ANIMATION_EFFECT);
            clip.effects.push(e);
          }
          e.params[kind] = { value: presetId };
          if (presetId) {
            const clear = kind === "combo" ? ["in", "out"] : ["combo"];
            for (const name of clear) e.params[name] = { value: "" };
          }
        }
      }
    },
  };
}
