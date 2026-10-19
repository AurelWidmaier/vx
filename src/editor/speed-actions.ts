import type { Clip } from "@vx/shared-types";
import { i18n } from "../app/i18n";
import { useUi } from "../app/ui-store";
import { liveSelection } from "./clip-actions";
import { setClipCurve, setClipSpeed } from "./commands/clips";
import {
  CUSTOM_PRESET,
  NONE_PRESET,
  curveIsModified,
  findPreset,
  presetPoints,
  resetTarget,
  toPresetPoints,
  type SpeedPreset,
} from "./speed-presets";
import { selectRootSequence, useEditor } from "./store";
import { averageSpeed } from "./timemap";
import { useUserSpeedPresets } from "./user-speed-presets";

type MediaClip = Extract<Clip, { type: "media" }>;

/**
 * Clip, dessen Tempo der Inspector bearbeitet: der ausgewählte Videoclip, sonst ein ausgewählter
 * Audioclip (gleiche Regel wie `ClipInspector`). Partner bekommen dieselbe Kurve über den Befehl.
 */
export function speedTarget(): MediaClip | null {
  const ids = new Set(liveSelection());
  const clips = selectRootSequence(useEditor.getState())
    .tracks.flatMap((t) => t.clips)
    .filter((c): c is MediaClip => c.type === "media" && ids.has(c.id));
  return clips.find((c) => c.stream === "video") ?? clips.find((c) => c.stream === "audio") ?? null;
}

const userPresets = () => useUserSpeedPresets.getState().presets;

function dispatchCurve(clip: MediaClip, preset: SpeedPreset): void {
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const input = { points: presetPoints(preset.points), basePresetId: preset.id };
  dispatch(setClipCurve(seq.id, [clip.id], input, useUi.getState().magnetic));
}

/** Kachel angeklickt: Vorlage laden (ein Undo-Schritt) bzw. „Keine“ = festes mittleres Tempo. */
export function applySpeedPreset(clip: MediaClip, id: string): void {
  if (id === NONE_PRESET) {
    if (clip.timeMap.kind === "constant") return;
    const { dispatch } = useEditor.getState();
    const seq = selectRootSequence(useEditor.getState());
    dispatch(setClipSpeed(seq.id, [clip.id], averageSpeed(clip), useUi.getState().magnetic));
    return;
  }
  const preset = findPreset(id, userPresets());
  if (preset) dispatchCurve(clip, preset);
}

export const canResetCurve = (): boolean => {
  const clip = speedTarget();
  return clip !== null && curveIsModified(clip, userPresets());
};

/** „Zurücksetzen“: Punkte der Herkunfts-Vorlage (ohne Herkunft: flach 1×). */
export function resetSpeedCurve(): void {
  const clip = speedTarget();
  if (clip && clip.timeMap.kind === "curve") dispatchCurve(clip, resetTarget(clip, userPresets()));
}

export const canSaveSpeedPreset = (): boolean => speedTarget()?.timeMap.kind === "curve";

/** „Als Voreinstellung speichern“: Namensdialog mit den Punkten der aktuellen Kurve. */
export function saveSpeedPreset(): void {
  const clip = speedTarget();
  if (!clip || clip.timeMap.kind !== "curve") return;
  const base = findPreset(clip.timeMap.basePresetId, userPresets());
  const baseName =
    base && base.id !== CUSTOM_PRESET ? (base.name ?? i18n.t(`speedPresets.${base.id}`)) : "";
  useUserSpeedPresets.getState().setDialog({
    mode: "save",
    points: toPresetPoints(clip.timeMap.points),
    initial: baseName || i18n.t("speedPresets.newName"),
  });
}
