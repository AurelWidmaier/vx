import type { Clip, EffectInstance, MediaAsset, ParamValue, Sequence } from "@vx/shared-types";
import { newEffectInstance } from "../../engine/effects";
import type { EditCommand } from "../command";

/** Effekt einer Maske; jede Maske ist eine eigene Instanz am Clip (`vx_core::effects::MASK_EFFECT`). */
export const MASK_EFFECT = "core.mask";
/** Höchstens so viele Masken wirken je Clip (`vx_core::effects::MAX_MASKS`). */
export const MAX_MASKS = 8;

export type MaskShape = "split" | "filmstrip" | "circle" | "rect" | "pen";
/** Worauf eine Maske wirkt: Clip ausschneiden (Video → Maske) oder Farbkorrektur begrenzen (Anpassen → Maske). */
export type MaskTarget = "clip" | "color";

export function maskTarget(mask: EffectInstance): MaskTarget {
  return mask.params.target?.value === "color" ? "color" : "clip";
}
export const MASK_SHAPES: readonly MaskShape[] = ["split", "filmstrip", "circle", "rect", "pen"];

/**
 * Startpfad der Stift-Maske: Quadrat über die Maskenbox. Format wie `vx_core::mask_path`: je Knoten
 * Anker, Griff davor, Griff danach im Maskenrahmen ±1.
 */
export const DEFAULT_PEN_PATH: [number, number][] = (
  [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as [number, number][]
).flatMap((p) => [p, p, p]);

/** Masken eines Clips (eines Ziels) in Anlege-Reihenfolge (= Reihenfolge der Kombination). */
export function clipMasks(clip: Clip, target?: MaskTarget): EffectInstance[] {
  return clip.effects.filter(
    (e) => e.effectId === MASK_EFFECT && (target === undefined || maskTarget(e) === target),
  );
}

export function maskShape(mask: EffectInstance): MaskShape {
  const v = mask.params.shape?.value;
  return MASK_SHAPES.includes(v as MaskShape) ? (v as MaskShape) : "rect";
}

/**
 * Seitenverhältnis (Breite/Höhe) einer Ebene in Anzeigerichtung: Quelle nach ihrer Drehung, für
 * Clips ohne Quelle (Anpassungsclip) die Sequenz. Masken rechnen in Anteilen dieser Fläche.
 */
export function layerAspect(seq: Sequence, clip: Clip, media: Record<string, MediaAsset>): number {
  const video = clip.type === "media" ? media[clip.mediaId]?.info.video : undefined;
  if (!video || video.width <= 0 || video.height <= 0) {
    return seq.format.width / Math.max(1, seq.format.height);
  }
  const turned = video.rotation === 90 || video.rotation === 270;
  return turned ? video.height / video.width : video.width / video.height;
}

/**
 * Startgröße einer Form: Kreis und Rechteck beginnen quadratisch mit der halben kürzeren Seite,
 * der Filmstreifen als Band über die volle Breite. `aspect` = Breite/Höhe der Ebene.
 */
export function maskShapeDefaults(shape: MaskShape, aspect: number): Record<string, ParamValue> {
  switch (shape) {
    case "circle":
    case "rect": {
      const side = 0.5 * Math.min(aspect, 1);
      return { shape, size: [side / aspect, side] };
    }
    case "pen": {
      const side = 0.5 * Math.min(aspect, 1);
      return { shape, size: [side / aspect, side], path: DEFAULT_PEN_PATH };
    }
    case "filmstrip":
      return { shape, size: [1, 0.3] };
    case "split":
      return { shape, size: [1, 1] };
  }
}

/** Neue Maske einer Form (Instanz mit eigener ID, damit die UI sie gleich auswählen kann). */
export function newMask(
  shape: MaskShape,
  aspect: number,
  target: MaskTarget = "clip",
): EffectInstance {
  const mask = newEffectInstance(MASK_EFFECT);
  mask.params.target = { value: target };
  for (const [name, value] of Object.entries(maskShapeDefaults(shape, aspect))) {
    mask.params[name] = { value };
  }
  return mask;
}

function findClip(draft: { sequences: Record<string, Sequence> }, sequenceId: string, id: string) {
  const seq = draft.sequences[sequenceId] as Sequence | undefined;
  const track = seq?.tracks.find((t) => t.clips.some((c) => c.id === id));
  if (!track || track.locked) return undefined;
  return track.clips.find((c) => c.id === id);
}

/** Maske an einen Clip hängen (höchstens `MAX_MASKS` je Ziel). */
export function addMask(sequenceId: string, clipId: string, mask: EffectInstance): EditCommand {
  return {
    labelKey: "commands.addMask",
    apply(draft) {
      const clip = findClip(draft, sequenceId, clipId);
      if (!clip || clipMasks(clip, maskTarget(mask)).length >= MAX_MASKS) return;
      clip.effects.push(structuredClone(mask));
    },
  };
}

export function removeMask(sequenceId: string, clipId: string, maskId: string): EditCommand {
  return {
    labelKey: "commands.removeMask",
    apply(draft) {
      const clip = findClip(draft, sequenceId, clipId);
      if (!clip) return;
      const i = clip.effects.findIndex((e) => e.id === maskId && e.effectId === MASK_EFFECT);
      if (i >= 0) clip.effects.splice(i, 1);
    },
  };
}

/**
 * Form einer Maske wechseln. Position, Drehung, Kante und Umkehren bleiben; die Größe startet neu
 * mit der Startgröße der Form (außer sie ist animiert – Keyframes bleiben unangetastet).
 */
export function setMaskShape(
  sequenceId: string,
  clipId: string,
  maskId: string,
  shape: MaskShape,
  aspect: number,
): EditCommand {
  return {
    labelKey: "commands.maskShape",
    apply(draft) {
      const clip = findClip(draft, sequenceId, clipId);
      const mask = clip?.effects.find((e) => e.id === maskId);
      if (!mask || maskShape(mask) === shape) return;
      for (const [name, value] of Object.entries(maskShapeDefaults(shape, aspect))) {
        if ((mask.params[name]?.keyframes?.length ?? 0) > 0) continue;
        // Ein gezeichneter Pfad bleibt, wenn man zwischendurch eine andere Form probiert.
        const path = mask.params[name]?.value;
        if (name === "path" && Array.isArray(path) && path.length > 0) continue;
        mask.params[name] = { ...mask.params[name], value };
      }
    },
  };
}

/** Alle Masken eines Ziels ein- oder ausschalten (Häkchen „Maske“). */
export function setMasksEnabled(
  sequenceId: string,
  clipId: string,
  enabled: boolean,
  target: MaskTarget = "clip",
): EditCommand {
  return {
    labelKey: "commands.toggleEffect",
    apply(draft) {
      const clip = findClip(draft, sequenceId, clipId);
      if (!clip) return;
      for (const mask of clipMasks(clip, target)) mask.enabled = enabled;
    },
  };
}
