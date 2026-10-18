import type { Clip, MediaAsset, ParamValue } from "@vx/shared-types";
import { coreIfLoaded } from "../engine/core";
import { paramSpec } from "../engine/effects";
import { evaluateParam } from "../engine/params";
import { liveSelection } from "./clip-actions";
import { sequenceToClipMarker } from "./commands/markers";
import { setClipParams } from "./commands/params";
import { clipEnd } from "./commands/timeline";
import { selectRootSequence, useEditor } from "./store";
import { useTransport } from "./transport";

type MediaClip = Extract<Clip, { type: "media" }>;

/** Ausgewählte, sichtbare Videoclips (ohne Ton). */
function selectedVideoClips(): MediaClip[] {
  const ids = new Set(liveSelection());
  return selectRootSequence(useEditor.getState())
    .tracks.filter((t) => t.kind === "video" && !t.locked)
    .flatMap((t) => t.clips)
    .filter((c): c is MediaClip => c.type === "media" && ids.has(c.id));
}

/** Inhaltszeit des Kopfs im Clip (für animierte Werte), sonst `undefined`. */
function clipTimeAtPlayhead(clip: Clip): number | undefined {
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

export type Alignment = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";

/**
 * Ebene an den Bildrand bzw. in die Mitte setzen. Die Ausdehnung (inkl. Größe, Drehung, Quell-
 * Rotation) kommt aus derselben Geometrie wie Vorschau und Export (`geometry::layer_quad`).
 */
export function alignClip(clipId: string, mode: Alignment): void {
  const core = coreIfLoaded();
  const { project, dispatch } = useEditor.getState();
  // Frisch aus dem Store: mehrere Klicks hintereinander bauen aufeinander auf.
  const clip = selectRootSequence(useEditor.getState())
    .tracks.flatMap((t) => t.clips)
    .find((c): c is MediaClip => c.id === clipId && c.type === "media");
  if (!clip) return;
  const asset = project.media[clip.mediaId] as MediaAsset | undefined;
  const video = asset?.kind === "image" || asset?.info.video ? asset.info.video : undefined;
  if (!core || !asset || !video) return;
  const { width, height } = selectRootSequence(useEditor.getState()).format;
  const at = clipTimeAtPlayhead(clip);
  const scale = Number(transformValue(clip, "scale", at));
  const uniform = transformValue(clip, "uniformScale", at) !== false;
  const layer = {
    clipId: clip.id,
    mediaId: clip.mediaId,
    kind: asset.kind,
    sourceTime: 0,
    sourceRotation: video.rotation,
    transform: {
      position: [0, 0],
      scale: [scale, uniform ? scale : Number(transformValue(clip, "scaleY", at))],
      rotation: Number(transformValue(clip, "rotation", at)),
      flip: [false, false],
    },
    opacity: 1,
  };
  const quad = core.layerQuad(
    JSON.stringify(layer),
    video.width,
    video.height,
    width,
    height,
    false,
  );
  // NDC-Ecken → halbe Ausdehnung in Sequenz-Pixeln
  let halfW = 0;
  let halfH = 0;
  for (let i = 0; i < 4; i++) {
    halfW = Math.max(halfW, Math.abs(quad[i * 4]) * (width / 2));
    halfH = Math.max(halfH, Math.abs(quad[i * 4 + 1]) * (height / 2));
  }
  const pos = transformValue(clip, "position", at);
  let [x, y] = Array.isArray(pos) ? [pos[0], pos[1]] : [0, 0];
  if (mode === "left") x = -width / 2 + halfW;
  if (mode === "hcenter") x = 0;
  if (mode === "right") x = width / 2 - halfW;
  if (mode === "top") y = -height / 2 + halfH;
  if (mode === "vcenter") y = 0;
  if (mode === "bottom") y = height / 2 - halfH;
  const round = (n: number) => Math.round(n * 100) / 100;
  dispatch(
    setClipParams(
      project.rootSequenceId,
      clip.id,
      "core.transform",
      { position: [round(x), round(y)] },
      undefined,
      at,
    ),
  );
}
