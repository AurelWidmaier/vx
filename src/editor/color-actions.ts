import { open } from "@tauri-apps/plugin-dialog";
import type { Clip } from "@vx/shared-types";
import { i18n } from "../app/i18n";
import { refreshLutLibrary } from "../engine/luts";
import { lutsIpc } from "../ipc/luts";
import { toast } from "../ui/toast-store";
import { useUi, type PipetteTarget } from "../app/ui-store";
import { liveSelection } from "./clip-actions";
import { setClipParams } from "./commands/params";
import { rangeOfColor } from "./hsl";
import { setClipsParams } from "./commands/params";
import { setColorManagement } from "./commands/project";
import { insertAdjustmentClip, isAdjustmentClip } from "./commands/timeline";
import { newId } from "./new-project";
import { selectRootSequence, useEditor } from "./store";
import { FLICKS_PER_SECOND } from "./time";
import { useTransport } from "./transport";
import { IDENTITY_CURVE, toneCurve, type CurvePoint } from "./tone-curve";

/** Kurven des Effekts `core.curves` (Parametername = Kanal). */
export const CURVE_CHANNELS = ["luma", "red", "green", "blue"] as const;
export type CurveChannel = (typeof CURVE_CHANNELS)[number];

/** Kleinster Abstand zweier Kurvenpunkte in x. */
export const CURVE_MIN_GAP = 0.02;

/** Ausgewählter Videoclip oder Anpassungsclip (Inspector „Anpassen“). */
export function colorTarget(): Clip | null {
  const ids = new Set(liveSelection());
  return (
    selectRootSequence(useEditor.getState())
      .tracks.flatMap((t) => t.clips)
      .find(
        (c) =>
          ids.has(c.id) && ((c.type === "media" && c.stream === "video") || isAdjustmentClip(c)),
      ) ?? null
  );
}

/** Gewählte Clips mit Farbkorrektur (Video- und Anpassungsclips). */
export function selectedColorClipIds(): string[] {
  const ids = new Set(liveSelection());
  return selectRootSequence(useEditor.getState())
    .tracks.flatMap((t) => t.clips)
    .filter(
      (c) => ids.has(c.id) && ((c.type === "media" && c.stream === "video") || isAdjustmentClip(c)),
    )
    .map((c) => c.id);
}

/** Eingangsfarbraum (Kameraprofil) für alle gewählten Clips – ein Undo-Schritt. */
export function setInputProfile(profile: string): void {
  const ids = selectedColorClipIds();
  if (ids.length === 0) return;
  const { dispatch } = useEditor.getState();
  dispatch(
    setClipsParams(selectRootSequence(useEditor.getState()).id, ids, "core.colorspace", {
      profile,
    }),
  );
}

export const isColorManaged = (): boolean => useEditor.getState().project.colorManagement;

/** Farbmanagement des Projekts umschalten (Befehl `color.toggleManagement`). */
export function toggleColorManagement(): void {
  const { dispatch } = useEditor.getState();
  dispatch(setColorManagement(!isColorManaged()));
}

/** Länge eines neuen Anpassungsclips. */
const ADJUSTMENT_SECONDS = 5;

/** Anpassungsclip am Abspielkopf einfügen und auswählen. */
export function addAdjustmentClip(): void {
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  const id = newId("c");
  dispatch(
    insertAdjustmentClip(
      seq.id,
      useTransport.getState().playhead,
      ADJUSTMENT_SECONDS * FLICKS_PER_SECOND,
      id,
    ),
  );
  useUi.getState().setSelectedClips([id]);
}

/** Punkte einer Kurve des Clips (Standard: neutral). */
export function curvePoints(clip: Clip, channel: CurveChannel): CurvePoint[] {
  const v = clip.effects.find((e) => e.effectId === "core.curves")?.params[channel]?.value;
  return Array.isArray(v) && Array.isArray(v[0]) ? (v as CurvePoint[]) : IDENTITY_CURVE;
}

/** Punkt bei x genau auf der Kurve einfügen (Form bleibt); `null`, wenn zu nah an einem Punkt. */
export function addCurvePoint(points: readonly CurvePoint[], x: number): CurvePoint[] | null {
  if (points.some((p) => Math.abs(p[0] - x) < CURVE_MIN_GAP)) return null;
  const y = toneCurve(points)(x);
  return [...points, [x, y] as CurvePoint].sort((a, b) => a[0] - b[0]);
}

/**
 * Pipette angewandt (Klick ins Player-Bild, Farbe 0..255): HSL → Farbbereich wählen; Kurve → Punkt
 * beim Tonwert des Bildpunkts (Luminanz bzw. Kanal) auf die Kurve setzen.
 */
export function applyPipette(target: PipetteTarget, r: number, g: number, b: number): void {
  if (target === "hsl") {
    const range = rangeOfColor(r, g, b);
    if (range !== null) useUi.getState().setHslRange(range);
    return;
  }
  const clip = colorTarget();
  if (!clip) return;
  const channel = target.slice("curve-".length) as CurveChannel;
  const value =
    channel === "luma"
      ? (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
      : (channel === "red" ? r : channel === "green" ? g : b) / 255;
  const next = addCurvePoint(curvePoints(clip, channel), value);
  if (!next) return;
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  dispatch(setClipParams(seq.id, clip.id, "core.curves", { [channel]: next }));
}

export const canEditColor = (): boolean => colorTarget() !== null;

/** LUT des gewählten Clips setzen (`""` = keine). Ein Undo-Schritt. */
export function setClipLut(id: string): void {
  const clip = colorTarget();
  if (!clip) return;
  const { dispatch } = useEditor.getState();
  const seq = selectRootSequence(useEditor.getState());
  dispatch(setClipParams(seq.id, clip.id, "core.lut", { lut: id }));
}

/**
 * „LUT importieren …“: `.cube` wählen, in Rust prüfen und in die Bibliothek kopieren, dann auf den
 * gewählten Clip legen. Fehler (kaputte Datei) als Hinweis mit der Ursache.
 */
export async function importLutDialog(): Promise<void> {
  const path = await open({
    multiple: false,
    filters: [{ name: i18n.t("inspector.lutFilter"), extensions: ["cube"] }],
  });
  if (typeof path !== "string") return;
  try {
    const entry = await lutsIpc.import(path);
    await refreshLutLibrary();
    if (colorTarget()) setClipLut(entry.id);
  } catch (err) {
    toast({ kind: "error", title: i18n.t("inspector.lutImportFailed"), message: String(err) });
  }
}
