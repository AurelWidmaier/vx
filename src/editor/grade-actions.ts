import type { Clip, EffectInstance, ParamValue } from "@vx/shared-types";
import { useUi, type PipetteTarget } from "../app/ui-store";
import { coreIfLoaded } from "../engine/core";
import { effectRef, EFFECT_MANIFESTS } from "../engine/effects";
import { evaluateParam } from "../engine/params";
import { averageRgb, probeLayer } from "../engine/preview-probe";
import { contentFrame, fromSequence } from "../panels/preview/mask-math";
import { colorTarget } from "./color-actions";
import { GRADE_EFFECT, chainBefore, gradeLayers } from "./commands/grade";
import { layerAspect } from "./commands/masks";
import { setClipParams } from "./commands/params";
import { selectRootSequence, useEditor } from "./store";
import { clipTimeAtPlayhead, layerGeometry } from "./transform-actions";

/**
 * Aktionen des Farb-Workspace auf der gewählten Grade-Ebene: Pipetten (Weißabgleich, Schwarz-/
 * Weißpunkt), „Auto“, Verfahren umstellen. Gemessen wird immer das Bild VOR der Ebene (über die
 * laufende Vorschau, `probeLayer`) – sonst würde die Pipette ihr eigenes Ergebnis messen. Gerechnet
 * wird in vx-core (WASM), derselben Mathematik wie Vorschau und Export.
 */

/** Gewählte Grade-Ebene des Clips; ohne Ebene `undefined` (die erste Änderung legt sie an). */
export function activeGradeLayer(clip: Clip): EffectInstance | undefined {
  const layers = gradeLayers(clip);
  const id = useUi.getState().gradeLayer;
  return layers.find((e) => e.id === id) ?? layers[0];
}

/** Bezug für Befehle: bestimmte Instanz bzw. `core.grade` (= erste, wird angelegt). */
export function gradeRefOf(layer: EffectInstance | undefined): string {
  return layer ? effectRef(GRADE_EFFECT, layer.id) : GRADE_EFFECT;
}

/** Werte der Ebene am Kopf als Name → Wert (für die WASM-Rechnungen). */
export function gradeValuesAt(layer: EffectInstance | undefined, at: number | null) {
  const core = coreIfLoaded();
  const out: Record<string, ParamValue> = {};
  for (const spec of EFFECT_MANIFESTS[GRADE_EFFECT]?.params ?? []) {
    out[spec.name] = evaluateParam(core, layer?.params[spec.name], spec.default, at);
  }
  return out;
}

/** Messung nur an Mediaclips mit Bild – Anpassungsclips wirken auf das Zusammengesetzte. */
export function canProbe(clip: Clip | null): clip is Clip & { type: "media" } {
  return clip !== null && clip.type === "media" && clip.stream === "video";
}

function dispatchValues(
  clip: Clip,
  layer: EffectInstance | undefined,
  values: Record<string, ParamValue>,
) {
  const seq = selectRootSequence(useEditor.getState());
  const at = clipTimeAtPlayhead(clip);
  useEditor
    .getState()
    .dispatch(setClipParams(seq.id, clip.id, gradeRefOf(layer), values, undefined, at));
}

/** Player-Punkt (Sequenz-Pixel, Ursprung oben links) → Anteile der Ebene in Anzeigerichtung. */
function layerPoint(clip: Clip, seqPoint: [number, number]): [number, number] | null {
  const g = layerGeometry(clip.id);
  if (!g) return null;
  const { project } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const aspect = layerAspect(seq, clip, project.media);
  const frame = contentFrame(g.fullCorners, g.position, g.flip, aspect);
  // Geometrie relativ zur Bildmitte.
  const p: [number, number] = [
    seqPoint[0] - seq.format.width / 2,
    seqPoint[1] - seq.format.height / 2,
  ];
  const [cx, cy] = fromSequence(frame, p);
  const u = cx / aspect;
  if (u < 0 || u > 1 || cy < 0 || cy > 1) return null;
  return [u, cy];
}

export const isGradePipette = (t: PipetteTarget) => t.startsWith("grade-");

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Werte einer Pipette auf einer Ebene (ohne sie zu setzen): misst um `at` (Anteile der Ebene in
 * Anzeigerichtung) mit `radius` Quellpixeln. `null`, wenn nicht messbar (Clip nicht im Bild, v1).
 */
export async function pipetteValues(
  clip: Clip,
  layer: EffectInstance | undefined,
  target: PipetteTarget,
  at: readonly [number, number],
  radius: number,
): Promise<Record<string, ParamValue> | null> {
  const core = coreIfLoaded();
  if (!canProbe(clip) || !core) return null;
  const result = await probeLayer({
    clipId: clip.id,
    before: chainBefore(clip, layer?.id ?? ""),
    at,
    radius,
  });
  if (!result) return null;
  const [r, g, b] = averageRgb(result);
  if (target === "grade-black") return { blackPoint: [r, g, b, 1] };
  if (target === "grade-white") return { whitePoint: [r, g, b, 1] };
  const values = gradeValuesAt(layer, clipTimeAtPlayhead(clip) ?? null);
  // Verfahren v1 kennt nur Kanalverstärkungen – die Pipette rechnet für v2.
  if (values.process === "v1") return null;
  const wb = core.gradeWhiteBalance(JSON.stringify(values), r, g, b);
  return wb.length === 2 ? { temperature: round2(wb[0]), tint: round2(wb[1]) } : null;
}

/**
 * Pipette der Grade-Ebene an einem Player-Punkt (gewählter Clip/Ebene). `average`: Strg/⌘-Klick =
 * Mittel über `pipetteRadius`. `true`, wenn etwas gesetzt wurde.
 */
export async function applyGradePipette(
  target: PipetteTarget,
  seqPoint: [number, number],
  average: boolean,
): Promise<boolean> {
  const clip = colorTarget();
  if (!canProbe(clip)) return false;
  const layer = activeGradeLayer(clip);
  const at = layerPoint(clip, seqPoint);
  if (!at) return false;
  const values = await pipetteValues(
    clip,
    layer,
    target,
    at,
    average ? useUi.getState().pipetteRadius : 0,
  );
  if (!values) return false;
  dispatchValues(clip, layer, values);
  return true;
}

/**
 * „Auto“-Vorschlag einer Ebene (Weißabgleich, Belichtung, Weiß, Schwarz) aus dem Bild vor der
 * Ebene am Kopf; bei Verfahren v1 ohne Weißabgleich. `null`, wenn nicht messbar.
 */
export async function autoValues(
  clip: Clip,
  layer: EffectInstance | undefined,
): Promise<Record<string, ParamValue> | null> {
  const core = coreIfLoaded();
  if (!canProbe(clip) || !core) return null;
  const result = await probeLayer({
    clipId: clip.id,
    before: chainBefore(clip, layer?.id ?? ""),
    maxSize: 256,
  });
  if (!result) return null;
  const n = result.width * result.height;
  const rgb = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    rgb[i * 3] = result.data[i * 4];
    rgb[i * 3 + 1] = result.data[i * 4 + 1];
    rgb[i * 3 + 2] = result.data[i * 4 + 2];
  }
  const values = gradeValuesAt(layer, clipTimeAtPlayhead(clip) ?? null);
  const s = core.gradeAuto(JSON.stringify(values), rgb);
  if (s.length !== 5) return null;
  const [temperature, tint, exposure, whites, blacks] = Array.from(s, round2);
  return {
    ...(values.process === "v1" ? {} : { temperature, tint }),
    exposure,
    whites,
    blacks,
  };
}

/** „Auto“ auf der gewählten Ebene des gewählten Clips: ein Undo-Schritt. */
export async function autoGrade(): Promise<boolean> {
  const clip = colorTarget();
  if (!canProbe(clip)) return false;
  const layer = activeGradeLayer(clip);
  const values = await autoValues(clip, layer);
  if (!values) return false;
  dispatchValues(clip, layer, values);
  return true;
}

/**
 * Verfahren v1 (früheres „Anpassen“) → v2: Werte, die zu setzen sind. Alles bleibt; der Weißabgleich
 * wird so umgerechnet, dass Weiß dieselbe Farbe bekommt wie mit den früheren Kanalverstärkungen. Die
 * Ton-Regler rechnen in v2 in anderer Reihenfolge (Weiß/Schwarz zuerst) – kleine Abweichungen sind
 * möglich.
 */
export function upgradeValues(layer: EffectInstance): Record<string, ParamValue> | null {
  const core = coreIfLoaded();
  if (!core || layer.params.process?.value !== "v1") return null;
  const values = gradeValuesAt(layer, null);
  const t = Number(values.temperature) || 0;
  const n = Number(values.tint) || 0;
  const next: Record<string, ParamValue> = { process: "v2" };
  if (t !== 0 || n !== 0) {
    // v1-Verstärkung auf Weiß; die v2-Korrektur, die genau diese Farbe neutralisiert, ist die
    // Gegenrichtung – also umgekehrte Vorzeichen.
    const gain = [1 + 0.3 * t, 1 - 0.2 * n, 1 - 0.3 * t];
    const norm = 0.2126 * gain[0] + 0.7152 * gain[1] + 0.0722 * gain[2];
    const wb = core.gradeWhiteBalance("{}", gain[0] / norm, gain[1] / norm, gain[2] / norm);
    if (wb.length === 2) {
      next.temperature = round2(-wb[0]);
      next.tint = round2(-wb[1]);
    }
  }
  return next;
}

/** Gewählte Ebene des gewählten Clips auf Verfahren v2 umstellen (ein Undo-Schritt). */
export function upgradeGradeProcess(): void {
  const clip = colorTarget();
  const layer = clip ? activeGradeLayer(clip) : undefined;
  const next = layer ? upgradeValues(layer) : null;
  if (clip && next) dispatchValues(clip, layer, next);
}

/** Ist die Ebene im Verfahren v1 (migriert aus „Anpassen“)? */
export function isLegacyLayer(clip: Clip | null): boolean {
  if (!clip) return false;
  const layer = activeGradeLayer(clip);
  return layer?.params.process?.value === "v1";
}
