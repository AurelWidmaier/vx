import type {
  Clip,
  EffectInstance,
  MediaAsset,
  Param,
  ParamValue,
  ProjectFile,
  Sequence,
} from "@vx/shared-types";
import { EFFECT_MANIFESTS, effectRef } from "../engine/effects";
import { easingOf } from "../editor/commands/params";
import { mainTrack, sequenceDuration } from "../editor/commands/timeline";
import { clipLocalAt } from "../editor/timemap";
import { fps, sec } from "./tool";

/**
 * Kompakte Sicht auf das Projekt für Claude: Zeiten in Sekunden, nur Parameter, die vom Standard
 * abweichen, eingebetteter Ton als Verweis am Videoclip statt als eigene Zeile.
 */

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Wert eines Parameters: fest oder Keyframes (Zeit in Sekunden ab Clipanfang). */
function describeParam(clip: Clip, param: Param): unknown {
  const keyframes = param.keyframes ?? [];
  if (keyframes.length === 0) return param.value;
  return {
    keyframes: keyframes.map((k) => ({
      time: sec(clipLocalAt(clip, k.t)),
      value: k.v,
      easing: easingOf(k) ?? (k.ease ? { bezier: k.ease } : k.interp),
    })),
  };
}

/** Parameter, die vom Manifest-Standard abweichen (bzw. animiert sind). */
function changedParams(
  clip: Clip,
  effectId: string,
  params: Record<string, Param>,
): Record<string, unknown> {
  const specs = EFFECT_MANIFESTS[effectId]?.params ?? [];
  const out: Record<string, unknown> = {};
  for (const [name, param] of Object.entries(params)) {
    const spec = specs.find((s) => s.name === name);
    const animated = (param.keyframes?.length ?? 0) > 0;
    if (!animated && spec && same(spec.default, param.value)) continue;
    out[name] = describeParam(clip, param);
  }
  return out;
}

function describeEffect(clip: Clip, e: EffectInstance): Record<string, unknown> {
  // Mehrfach erlaubte Effekte (Masken, Bildeffekte) brauchen den Instanz-Bezug.
  const multi = clip.effects.filter((x) => x.effectId === e.effectId).length > 1;
  return {
    ref: multi || e.effectId === "core.mask" ? effectRef(e.effectId, e.id) : e.effectId,
    ...(e.enabled ? {} : { enabled: false }),
    params: changedParams(clip, e.effectId, e.params),
  };
}

function clipKind(clip: Clip, media: Record<string, MediaAsset>): string {
  if (clip.type === "generator") {
    return (
      {
        "core.text": "text",
        "core.sticker": "sticker",
        "core.adjustment": "adjustment",
        "core.fx": "effect",
        "core.motion": "motion",
      }[clip.generatorId] ?? clip.generatorId
    );
  }
  return media[clip.mediaId]?.kind === "image" ? "image" : clip.stream;
}

export function describeClip(
  clip: Clip,
  project: ProjectFile,
  seq: Sequence,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: clip.id,
    kind: clipKind(clip, project.media),
    start: sec(clip.start),
    end: sec(clip.start + clip.duration),
    ...(clip.enabled ? {} : { enabled: false }),
  };
  if (clip.type === "media") {
    const asset = project.media[clip.mediaId] as MediaAsset | undefined;
    out.media = { id: clip.mediaId, name: asset?.name };
    const map = clip.timeMap;
    out.sourceIn = sec(clip.sourceIn);
    if (map.kind === "constant") {
      out.sourceOut = sec(clip.sourceIn + clip.duration * map.speed);
      if (map.speed !== 1) out.speed = map.speed;
    } else {
      out.speed = map.kind; // "curve" | "freeze"
    }
    if (clip.reversed) out.reversed = true;
    if (clip.stream === "video" && clip.linkGroup) {
      const audio = seq.tracks
        .flatMap((t) => t.clips)
        .find((c) => c !== clip && c.linkGroup === clip.linkGroup);
      if (audio) out.audioClipId = audio.id;
    }
  } else {
    const params = changedParams(clip, clip.generatorId, clip.params);
    if (Object.keys(params).length > 0) out.params = params;
    if (clip.generatorId === "core.text") out.text = clip.params.text?.value;
  }
  // Grund-Effekte (Transform, Deckkraft, Lautstärke) hängt jeder Clip – nur nennen, wenn verändert.
  // Alle anderen (Bildeffekte, Masken, Farbe) sind eine Entscheidung und werden immer genannt.
  const effects = clip.effects
    .map((e) => ({ kind: EFFECT_MANIFESTS[e.effectId]?.kind, out: describeEffect(clip, e) }))
    .filter(
      ({ kind, out }) =>
        kind !== "base" || out.enabled === false || Object.keys(out.params as object).length > 0,
    )
    .map(({ out }) => out);
  if (effects.length > 0) out.effects = effects;
  if (clip.markers.length > 0) out.markers = clip.markers.length;
  return out;
}

export function describeProject(
  project: ProjectFile,
  extra: { playhead: number; magnetic: boolean; selectedClips: string[]; filePath: string | null },
): Record<string, unknown> {
  const seq = project.sequences[project.rootSequenceId];
  const main = mainTrack(seq);
  const isEmbedded = (c: Clip) => c.type === "media" && c.embedded === true;
  return {
    name: project.name,
    file: extra.filePath,
    format: {
      width: seq.format.width,
      height: seq.format.height,
      fps: fps(seq.format.frameRate),
    },
    duration: sec(sequenceDuration(seq)),
    playhead: sec(extra.playhead),
    magneticMainTrack: extra.magnetic,
    selectedClips: extra.selectedClips,
    // Video-Spuren von oben nach unten lesen sich wie im Editor: oberste Ebene zuerst.
    tracks: seq.tracks.map((t) => ({
      id: t.id,
      kind: t.kind,
      name: t.name,
      ...(t === main ? { main: true } : {}),
      ...(t.locked ? { locked: true } : {}),
      ...(t.hidden ? { hidden: true } : {}),
      ...(t.muted ? { muted: true } : {}),
      clips: t.clips.filter((c) => !isEmbedded(c)).map((c) => describeClip(c, project, seq)),
      ...(t.clips.some(isEmbedded)
        ? { embeddedAudioClips: t.clips.filter(isEmbedded).length }
        : {}),
      ...(t.transitions.length > 0
        ? {
            transitions: t.transitions.map((tr) => ({
              id: tr.id,
              from: tr.fromClipId,
              to: tr.toClipId,
              transition: tr.effect.effectId,
              duration: sec(tr.duration),
            })),
          }
        : {}),
    })),
    markers: seq.markers.map((m) => ({ time: sec(m.t), label: m.label, color: m.color })),
  };
}

/** Medienpool für Claude. */
export function describeMedia(project: ProjectFile, used: Set<string>): Record<string, unknown>[] {
  return Object.values(project.media).map((m) => {
    const v = m.info.video;
    return {
      id: m.id,
      name: m.name,
      kind: m.kind,
      path: m.path,
      ...(m.kind === "image" ? {} : { duration: sec(m.info.duration) }),
      ...(v
        ? {
            width: v.rotation % 180 === 0 ? v.width : v.height,
            height: v.rotation % 180 === 0 ? v.height : v.width,
            fps: fps(v.frameRate),
            ...(v.bitDepth > 8 ? { bitDepth: v.bitDepth } : {}),
            ...(v.color.transfer === "smpte2084" || v.color.transfer === "arib-std-b67"
              ? { hdr: true }
              : {}),
          }
        : {}),
      hasAudio: m.info.audio !== undefined,
      used: used.has(m.id),
    };
  });
}

/** Werte eines Parameters lesbar (für Fehlermeldungen). */
export const showValue = (v: ParamValue) => JSON.stringify(v);
