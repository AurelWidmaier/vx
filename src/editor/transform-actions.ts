import type {
  Clip,
  MediaAsset,
  MediaKind,
  ParamValue,
  StickerSpec,
  TextSpec,
} from "@vx/shared-types";
import { stickerSize, textSize } from "../engine/preview-engine";
import { coreIfLoaded } from "../engine/core";
import { paramSpec } from "../engine/effects";
import { evaluateParam } from "../engine/params";
import { liveSelection } from "./clip-actions";
import { sequenceToClipMarker } from "./commands/markers";
import { setClipParams } from "./commands/params";
import { clipEnd, isStickerClip, isTextClip } from "./commands/timeline";
import { selectRootSequence, useEditor } from "./store";
import { useTransport } from "./transport";

type MediaClip = Extract<Clip, { type: "media" }>;
type GeneratorClip = Extract<Clip, { type: "generator" }>;

/** Ausgewählte, sichtbare Videoclips (ohne Ton). */
function selectedVideoClips(): MediaClip[] {
  const ids = new Set(liveSelection());
  return selectRootSequence(useEditor.getState())
    .tracks.filter((t) => t.kind === "video" && !t.locked)
    .flatMap((t) => t.clips)
    .filter((c): c is MediaClip => c.type === "media" && ids.has(c.id));
}

/** Inhaltszeit des Kopfs im Clip (für animierte Werte), sonst `undefined`. */
export function clipTimeAtPlayhead(clip: Clip): number | undefined {
  const t = useTransport.getState().playhead;
  return t >= clip.start && t < clipEnd(clip) ? sequenceToClipMarker(clip, t) : undefined;
}

function transformValue(clip: Clip, name: string, at: number | undefined): ParamValue {
  const effect = clip.effects.find((e) => e.effectId === "core.transform");
  return evaluateParam(
    coreIfLoaded(),
    effect?.params[name],
    paramSpec("core.transform", name).default,
    at ?? null,
  );
}

export const hasVideoSelection = () => selectedVideoClips().length > 0;

/** Spiegeln (Werkzeugleiste) für die ausgewählten Videoclips umschalten (ein Schritt je Clip). */
export function flipSelection(axis: "flipX" | "flipY"): void {
  const clips = selectedVideoClips();
  const { project, dispatch } = useEditor.getState();
  for (const clip of clips) {
    const on = transformValue(clip, axis, undefined) === true;
    dispatch(
      setClipParams(project.rootSequenceId, clip.id, "core.transform", { [axis]: !on }, "flip"),
    );
  }
  useEditor.getState().endGesture();
}

/** Drehen (Werkzeugleiste): +90° im Uhrzeigersinn (animiert: als Keyframe am Kopf). */
export function rotateSelection90(): void {
  const { project, dispatch } = useEditor.getState();
  for (const clip of selectedVideoClips()) {
    const at = clipTimeAtPlayhead(clip);
    const current = Number(transformValue(clip, "rotation", at));
    dispatch(
      setClipParams(
        project.rootSequenceId,
        clip.id,
        "core.transform",
        { rotation: current + 90 },
        "rotate90",
        at,
      ),
    );
  }
  useEditor.getState().endGesture();
}

const CROP = ["cropLeft", "cropTop", "cropRight", "cropBottom"];

export type Alignment = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";

/** Ebene eines Clips am Kopf: sichtbare Ecken und die aktuellen Transform-Werte. */
export interface LayerGeometry {
  clip: MediaClip | GeneratorClip;
  /** Clip-Inhaltszeit des Kopfs (`undefined` = außerhalb; dann gelten die Werte am Clipanfang). */
  at: number | undefined;
  /**
   * Sichtbare Ecken in Sequenz-Pixeln relativ zur Position (Ursprung = Ebenenmitte, y nach unten),
   * Reihenfolge oben links, unten links, oben rechts, unten rechts (wie `layer_quad`).
   */
  corners: [number, number][];
  position: [number, number];
  scale: number;
  scaleY: number;
  uniform: boolean;
  rotation: number;
  /** Zuschnitt [links, oben, rechts, unten] und die Ecken der ungeschnittenen Ebene (Zuschneiden). */
  crop: [number, number, number, number];
  fullCorners: [number, number][];
  flip: [boolean, boolean];
}

/**
 * Geometrie einer Ebene aus derselben Rechnung wie Vorschau und Export (`geometry::layer_quad`):
 * Ausrichten und der Rahmen im Player benutzen sie. `null`, solange der Kern lädt oder ohne Bild.
 */
export function layerGeometry(clipId: string): LayerGeometry | null {
  const core = coreIfLoaded();
  const { project } = useEditor.getState();
  // Frisch aus dem Store: mehrere Aktionen hintereinander bauen aufeinander auf.
  const found = selectRootSequence(useEditor.getState())
    .tracks.flatMap((t) => t.clips)
    .find((c) => c.id === clipId);
  if (!found || !core) return null;
  const { width, height } = selectRootSequence(useEditor.getState()).format;
  const at = clipTimeAtPlayhead(found);
  let clip: MediaClip | GeneratorClip;
  let kind: MediaKind;
  let video: { width: number; height: number; rotation: number };
  if (found.type === "media") {
    const asset = project.media[found.mediaId] as MediaAsset | undefined;
    const info = asset?.kind === "image" || asset?.info.video ? asset.info.video : undefined;
    if (!asset || !info) return null;
    clip = found;
    kind = asset.kind;
    video = info;
  } else if (isTextClip(found) && found.type === "generator") {
    // Text: Größe des gerasterten Bilds (1:1 in Sequenz-Pixeln, wie `layer_quad`).
    const spec = JSON.parse(core.textSpec(JSON.stringify(found), at ?? 0, height)) as TextSpec;
    const size = textSize(spec);
    if (!size) return null;
    clip = found;
    kind = "text";
    video = { ...size, rotation: 0 };
  } else if (isStickerClip(found) && found.type === "generator") {
    // Sticker: ebenfalls 1:1 in der gerasterten Größe.
    const spec = JSON.parse(
      core.stickerSpec(JSON.stringify(found), at ?? 0, height),
    ) as StickerSpec;
    const size = stickerSize(spec);
    if (!size) return null;
    clip = found;
    kind = "sticker";
    video = { ...size, rotation: 0 };
  } else return null;
  const scale = Number(transformValue(clip, "scale", at));
  const scaleY = Number(transformValue(clip, "scaleY", at));
  const uniform = transformValue(clip, "uniformScale", at) !== false;
  const rotation = Number(transformValue(clip, "rotation", at));
  const crop = CROP.map((n) => Number(transformValue(clip, n, at))) as [
    number,
    number,
    number,
    number,
  ];
  const layer = {
    clipId: clip.id,
    mediaId: clip.type === "media" ? clip.mediaId : "",
    kind,
    sourceTime: 0,
    sourceRotation: video.rotation,
    transform: {
      position: [0, 0],
      scale: [scale, uniform ? scale : scaleY],
      rotation,
      flip: [
        transformValue(clip, "flipX", at) === true,
        transformValue(clip, "flipY", at) === true,
      ],
      crop,
    },
    opacity: 1,
  };
  // NDC → Sequenz-Pixel (y nach unten)
  const cornersOf = (l: typeof layer) => {
    const quad = core.layerQuad(JSON.stringify(l), video.width, video.height, width, height, false);
    return [0, 1, 2, 3].map(
      (i) => [quad[i * 4] * (width / 2), -quad[i * 4 + 1] * (height / 2)] as [number, number],
    );
  };
  const corners = cornersOf(layer);
  const fullCorners = cornersOf({
    ...layer,
    transform: { ...layer.transform, crop: [0, 0, 0, 0] },
  });
  const pos = transformValue(clip, "position", at);
  return {
    clip,
    at,
    corners,
    position:
      Array.isArray(pos) && typeof pos[0] === "number" && typeof pos[1] === "number"
        ? [pos[0], pos[1]]
        : [0, 0],
    scale,
    scaleY,
    uniform,
    rotation,
    crop,
    fullCorners,
    flip: layer.transform.flip as [boolean, boolean],
  };
}

/** Was die Masken-Griffe im Player brauchen: Clip, Inhaltszeit und die Fläche (Sequenz-Pixel). */
export interface MaskLayerGeometry {
  clip: Clip;
  at: number | undefined;
  /** Sichtbare Ecken (Reihenfolge wie `layer_quad`), relativ zur Position. */
  corners: [number, number][];
  /** Ungeschnittene Ecken – darin liegen die Masken (Anteile der Ebene). */
  fullCorners: [number, number][];
  position: [number, number];
  flip: [boolean, boolean];
}

/**
 * Fläche für Masken-Griffe: Medienclips wie `layerGeometry`; ein Anpassungsclip wirkt auf das ganze
 * Bild, seine Masken liegen also im Sequenz-Bild (wie im Renderer: Effekte auf dem Gesamtbild).
 */
export function maskGeometry(clipId: string): MaskLayerGeometry | null {
  const media = layerGeometry(clipId);
  if (media) return media;
  const seq = selectRootSequence(useEditor.getState());
  const clip = seq.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
  if (!clip || clip.type !== "generator") return null;
  const hw = seq.format.width / 2;
  const hh = seq.format.height / 2;
  const corners: [number, number][] = [
    [-hw, -hh],
    [-hw, hh],
    [hw, -hh],
    [hw, hh],
  ];
  return {
    clip,
    at: clipTimeAtPlayhead(clip),
    corners,
    fullCorners: corners,
    position: [0, 0],
    flip: [false, false],
  };
}

/**
 * Ebene an den Bildrand bzw. in die Mitte setzen. Die Ausdehnung (inkl. Größe, Drehung, Quell-
 * Rotation, Zuschnitt) kommt aus derselben Geometrie wie Vorschau und Export.
 */
export function alignClip(clipId: string, mode: Alignment): void {
  const g = layerGeometry(clipId);
  if (!g) return;
  const { project, dispatch } = useEditor.getState();
  const { width, height } = selectRootSequence(useEditor.getState()).format;
  // Zugeschnitten liegt der sichtbare Bereich nicht symmetrisch um die Position → Min/Max.
  const xs = g.corners.map((c) => c[0]);
  const ys = g.corners.map((c) => c[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let [x, y] = g.position;
  if (mode === "left") x = -width / 2 - x0;
  if (mode === "hcenter") x = -(x0 + x1) / 2;
  if (mode === "right") x = width / 2 - x1;
  if (mode === "top") y = -height / 2 - y0;
  if (mode === "vcenter") y = -(y0 + y1) / 2;
  if (mode === "bottom") y = height / 2 - y1;
  const round = (n: number) => Math.round(n * 100) / 100;
  dispatch(
    setClipParams(
      project.rootSequenceId,
      g.clip.id,
      "core.transform",
      { position: [round(x), round(y)] },
      undefined,
      g.at,
    ),
  );
}
