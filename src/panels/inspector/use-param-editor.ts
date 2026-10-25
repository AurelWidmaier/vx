import type { Clip, ParamValue } from "@vx/shared-types";
import { setClipParams, setEffectEnabled } from "../../editor/commands/params";
import { useEditor } from "../../editor/store";
import { effectManifest } from "../../engine/effects";

/** Effekt eines Clips nach Manifest-ID (erste Instanz). */
export const effectOf = (clip: Clip | undefined, id: string) =>
  clip?.effects.find((e) => e.effectId === id);

/** Abschnittstitel = Name des Effekts aus seinem Manifest. */
export function paramLabelOf(effectId: string, language: string): string {
  const { label } = effectManifest(effectId);
  return language.startsWith("de") ? label.de : label.en;
}

/** Ändern/Geste-beenden für einen Effekt eines Clips. */
export function useParamEditor(clip: Clip, effectId: string, at: number | null) {
  const sequenceId = useEditor((s) => s.project.rootSequenceId);
  const dispatch = useEditor((s) => s.dispatch);
  const endGesture = useEditor((s) => s.endGesture);
  return {
    // Animierte Parameter bekommen den Wert als Keyframe am Kopf (`at`).
    set: (values: Record<string, ParamValue>, gesture?: string) =>
      dispatch(setClipParams(sequenceId, clip.id, effectId, values, gesture, at ?? undefined)),
    end: endGesture,
    setEnabled: (enabled: boolean) =>
      dispatch(setEffectEnabled(sequenceId, clip.id, effectId, enabled)),
  };
}
