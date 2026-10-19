import type { Clip, CurveMode, FrameBlend, SpeedPoint } from "@vx/shared-types";
import { create } from "zustand";
import { i18n } from "../app/i18n";
import { useUi } from "../app/ui-store";
import { liveSelection } from "./clip-actions";
import { setClipCurve, setClipSpeed, setFrameBlend } from "./commands/clips";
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
import { newId } from "./new-project";
import { addPoint, canRemovePoint, movePoint, removePoint, setPointMode } from "./speed-curve";
import { frameToFlicks } from "./time";
import { averageSpeed, sourceAt, sourceSpan } from "./timemap";
import { useTransport } from "./transport";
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

/** Zwischenbilder der Kurve des Clips (und seiner Partner) setzen. */
export function setCurveFrameBlend(clip: MediaClip, frameBlend: FrameBlend): void {
  if (clip.timeMap.kind !== "curve" || clip.timeMap.frameBlend === frameBlend) return;
  const { dispatch } = useEditor.getState();
  dispatch(setFrameBlend(selectRootSequence(useEditor.getState()).id, [clip.id], frameBlend));
}

/** Kachel angeklickt: Vorlage laden (ein Undo-Schritt) bzw. „Keine“ = festes mittleres Tempo. */
export function applySpeedPreset(clip: MediaClip, id: string): void {
  if (clip.timeMap.kind === "freeze") return;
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

// ---------------------------------------------------------------------------
// Punkt-Editor: gewählter Punkt + Befehle (hinzufügen, entfernen, schieben)
// ---------------------------------------------------------------------------

interface SpeedEditorState {
  /** Gewählter Punkt im Kurven-Editor (gehört zu `clipId`). */
  clipId: string | null;
  pointId: string | null;
  selectPoint(clipId: string | null, pointId: string | null): void;
}

export const useSpeedEditor = create<SpeedEditorState>()((set) => ({
  clipId: null,
  pointId: null,
  selectPoint: (clipId, pointId) => set({ clipId, pointId }),
}));

type CurveClip = MediaClip & { timeMap: Extract<MediaClip["timeMap"], { kind: "curve" }> };

function curveTarget(): CurveClip | null {
  const clip = speedTarget();
  return clip && clip.timeMap.kind === "curve" ? (clip as CurveClip) : null;
}

/**
 * Neue Punkte der Kurve des Inspector-Clips übernehmen (Herkunft bleibt, damit „Zurücksetzen“
 * funktioniert). `gesture` fasst eine Zieh-Geste zu einem Undo-Schritt zusammen.
 */
export function editCurvePoints(points: readonly SpeedPoint[], gesture?: string): void {
  const clip = curveTarget();
  if (!clip) return;
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const input = { points, basePresetId: clip.timeMap.basePresetId };
  dispatch(setClipCurve(seq.id, [clip.id], input, useUi.getState().magnetic, gesture));
}

/** Lage des Abspielkopfs auf der Kurve (x = Anteil der Quellstrecke) oder `null` außerhalb. */
export function playheadX(clip: MediaClip, playhead: number): number | null {
  if (playhead < clip.start || playhead >= clip.start + clip.duration) return null;
  const span = sourceSpan(clip.timeMap, clip.duration);
  if (span <= 0) return null;
  return (
    (sourceAt(clip.timeMap, clip.sourceIn, clip.duration, playhead - clip.start) - clip.sourceIn) /
    span
  );
}

/** Punkt „unter“ dem Abspielkopf (± `tolerance` in x), sonst `null`. */
function pointAtPlayhead(clip: CurveClip, tolerance: number): SpeedPoint | null {
  const x = playheadX(clip, useTransport.getState().playhead);
  if (x === null) return null;
  return clip.timeMap.points.find((p) => Math.abs(p.x - x) <= tolerance) ?? null;
}

/** Toleranz in x für „Kopf steht auf einem Punkt“ (≈ 3 px im Editor; vom Editor gesetzt). */
let headTolerance = 0.01;
export function setHeadTolerance(x: number): void {
  headTolerance = x;
}

function selectedPoint(clip: CurveClip): SpeedPoint | null {
  const { clipId, pointId } = useSpeedEditor.getState();
  if (clipId !== clip.id) return null;
  return clip.timeMap.points.find((p) => p.id === pointId) ?? null;
}

/** „+“: Punkt am Abspielkopf (nur wenn der Kopf im Clip und nicht schon auf einem Punkt steht). */
export function canAddPointAtPlayhead(): boolean {
  const clip = curveTarget();
  if (!clip) return false;
  const x = playheadX(clip, useTransport.getState().playhead);
  return x !== null && pointAtPlayhead(clip, headTolerance) === null && x > 0 && x < 1;
}

export function addPointAtPlayhead(): void {
  const clip = curveTarget();
  const x = clip && playheadX(clip, useTransport.getState().playhead);
  if (!clip || x === null || x === undefined) return;
  const id = newId("sp");
  const next = addPoint(clip.timeMap.points, x, id);
  if (!next) return;
  editCurvePoints(next);
  useSpeedEditor.getState().selectPoint(clip.id, id);
}

/** Zu entfernender Punkt: der gewählte, sonst der unter dem Abspielkopf (Endpunkte nie). */
function removable(clip: CurveClip): SpeedPoint | null {
  const p = selectedPoint(clip) ?? pointAtPlayhead(clip, headTolerance);
  return p && canRemovePoint(clip.timeMap.points, p.id) ? p : null;
}

export function canRemoveSpeedPoint(): boolean {
  const clip = curveTarget();
  return clip !== null && removable(clip) !== null;
}

export function removeSpeedPoint(id?: string): void {
  const clip = curveTarget();
  if (!clip) return;
  const target = id ? clip.timeMap.points.find((p) => p.id === id) : removable(clip);
  if (!target || !canRemovePoint(clip.timeMap.points, target.id)) return;
  editCurvePoints(removePoint(clip.timeMap.points, target.id));
  useSpeedEditor.getState().selectPoint(clip.id, null);
}

/** „−“ statt „+“ zeigen: der Kopf steht auf einem entfernbaren Punkt. */
export function playheadOnPoint(): boolean {
  const clip = curveTarget();
  const p = clip && pointAtPlayhead(clip, headTolerance);
  return !!clip && !!p && canRemovePoint(clip.timeMap.points, p.id);
}

export const hasSelectedPoint = (): boolean => {
  const clip = curveTarget();
  return clip !== null && selectedPoint(clip) !== null;
};

/** Pfeiltasten: ←/→ ein Quellbild, ↑/↓ ±0,1× (bzw. ±1× mit Umschalt). Ein Undo-Schritt je Serie. */
export function nudgeSelectedPoint(dx: "left" | "right" | null, dSpeed: number): void {
  const clip = curveTarget();
  const p = clip && selectedPoint(clip);
  if (!clip || !p) return;
  const seq = selectRootSequence(useEditor.getState());
  const span = sourceSpan(clip.timeMap, clip.duration);
  const frame = frameToFlicks(1, seq.format.frameRate);
  const step = span > 0 ? frame / span : 0;
  const x = p.x + (dx === "left" ? -step : dx === "right" ? step : 0);
  editCurvePoints(movePoint(clip.timeMap.points, p.id, x, p.speed + dSpeed), `nudge:${p.id}`);
}

export function setSelectedPointMode(id: string, mode: CurveMode): void {
  const clip = curveTarget();
  if (clip) editCurvePoints(setPointMode(clip.timeMap.points, id, mode));
}
