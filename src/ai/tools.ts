import type { Clip, Keyframe, ParamSpec, ParamValue } from "@vx/shared-types";
import { useUi } from "../app/ui-store";
import {
  EFFECT_MANIFESTS,
  effectManifest,
  newEffectInstance,
  refEffectId,
} from "../engine/effects";
import { ANIMATION_PRESETS } from "../editor/animations";
import { ANIMATION_EFFECT, setAnimation } from "../editor/commands/animation";
import {
  deleteClips,
  moveClips,
  setClipSpeed,
  splitClips,
  trimClip,
  withLinked,
} from "../editor/commands/clips";
import { addClipEffect } from "../editor/commands/fx";
import {
  addMask,
  clipMasks,
  layerAspect,
  MASK_EFFECT,
  MASK_SHAPES,
  MAX_MASKS,
  newMask,
  type MaskShape,
} from "../editor/commands/masks";
import { usedMediaIds } from "../editor/commands/media";
import {
  EASING_PRESETS,
  gsapEasing,
  makeKeyframe,
  setClipParams,
  setGeneratorParams,
  setParamKeyframes,
  type EasingSpec,
} from "../editor/commands/params";
import { setSequenceSettings } from "../editor/commands/project";
import {
  insertEffectClip,
  insertMediaClip,
  insertTextClip,
  sequenceDuration,
} from "../editor/commands/timeline";
import { removeTransition, setTransition } from "../editor/commands/transitions";
import { importPaths } from "../editor/media-import";
import {
  ASPECT_PRESETS,
  DEFAULT_SETTINGS,
  FRAME_RATES,
  MAX_FRAME_EDGE,
  MIN_FRAME_EDGE,
  newId,
  type AspectPreset,
  type SequenceSettings,
} from "../editor/new-project";
import { startNewProject } from "../editor/project-actions";
import { selectIsDirty, useEditor } from "../editor/store";
import { TEXT_STYLES, TEXT_TEMPLATES } from "../editor/text-actions";
import { clipSourceAt } from "../editor/timemap";
import { useTransport } from "../editor/transport";
import { compileMotion, declToSpec, isMotionClip, SCRIPT_PARAM } from "../editor/motion";
import { coreIfLoaded } from "../engine/core";
import { describeClip, describeMedia, describeProject } from "./describe";
import {
  findClip,
  findTrack,
  newTrackIndex,
  num,
  obj,
  optBool,
  optNum,
  optStr,
  S,
  sec,
  str,
  strList,
  toFlicks,
  ToolError,
  type AiTool,
  type Args,
  type JsonSchema,
  type ToolContext,
} from "./tool";

const label = (l: { de: string; en: string }) => l.en;

/** Alle Clip-IDs der Sequenz (für „was ist neu“ nach einem Befehl). */
const allClipIds = (ctx: ToolContext) =>
  new Set(ctx.seq().tracks.flatMap((t) => t.clips.map((c) => c.id)));

function newClips(ctx: ToolContext, before: Set<string>): Record<string, unknown>[] {
  const seq = ctx.seq();
  return (
    seq.tracks
      .flatMap((t) => t.clips)
      // Eingebetteter Ton steht als `audioClipId` am Videoclip – nicht doppelt melden.
      .filter((c) => !before.has(c.id) && !(c.type === "media" && c.embedded === true))
      .map((c) => describeClip(c, ctx.project(), seq))
  );
}

export function clipInfo(ctx: ToolContext, clipId: string): Record<string, unknown> {
  return describeClip(findClip(ctx.seq(), clipId).clip, ctx.project(), ctx.seq());
}

// ---- Parameterwerte prüfen -------------------------------------------------------

/** Manifest-Parameter zu Effekt-Bezug bzw. Generator des Clips. */
function specFor(clip: Clip, effect: string, name: string): ParamSpec {
  // Motion Graphics: Einstellungen meldet das Skript selbst (`params()`), nicht das Manifest.
  if (
    effect === "generator" &&
    isMotionClip(clip) &&
    clip.type === "generator" &&
    name !== SCRIPT_PARAM
  ) {
    const core = coreIfLoaded();
    const script = clip.params[SCRIPT_PARAM]?.value;
    const result = core && typeof script === "string" ? compileMotion(core, script) : null;
    const decl = result?.ok ? result.params.find((d) => d.name === name) : undefined;
    if (!decl) throw new ToolError(`The motion graphic has no setting "${name}".`);
    return declToSpec(decl);
  }
  return specOf(effect === "generator" ? generatorOf(clip) : refEffectId(effect), name);
}

function specOf(effectId: string, name: string): ParamSpec {
  const spec = EFFECT_MANIFESTS[effectId]?.params.find((p) => p.name === name);
  if (!spec) {
    throw new ToolError(
      `"${effectId}" has no parameter "${name}". Use vx_catalog {kind:"params", effect:"${effectId}"}.`,
    );
  }
  return spec;
}

function generatorOf(clip: Clip): string {
  if (clip.type !== "generator") {
    throw new ToolError(`Clip "${clip.id}" is not a generator clip (text/sticker/effect).`);
  }
  return clip.generatorId;
}

const isNums = (v: unknown, n: number) =>
  Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number" && Number.isFinite(x));

/** Prüft und begrenzt einen Wert nach dem Manifest (Claude bekommt verständliche Fehler). */
function checkValue(spec: ParamSpec, v: unknown): ParamValue {
  const fail = (what: string): never => {
    throw new ToolError(`Parameter "${spec.name}" expects ${what}, got ${JSON.stringify(v)}.`);
  };
  switch (spec.type) {
    case "number": {
      if (typeof v !== "number" || !Number.isFinite(v)) return fail("a number");
      return Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, v));
    }
    case "bool":
      return typeof v === "boolean" ? v : fail("true/false");
    case "text": {
      if (typeof v !== "string") return fail("a string");
      if (spec.options && !spec.options.some((o) => o.value === v)) {
        return fail(`one of ${spec.options.map((o) => JSON.stringify(o.value)).join(", ")}`);
      }
      return v;
    }
    case "vec2":
      return isNums(v, 2) ? (v as [number, number]) : fail("[x, y]");
    case "color":
      return isNums(v, 4) ? (v as [number, number, number, number]) : fail("[r, g, b, a] in 0..1");
    case "points":
      return Array.isArray(v) && v.every((p) => isNums(p, 2))
        ? (v as [number, number][])
        : fail("a list of [x, y]");
  }
}

function checkEasing(v: unknown): EasingSpec {
  if (v === undefined) return "easeInOut";
  if (typeof v === "string" && (EASING_PRESETS as readonly string[]).includes(v)) {
    return v as EasingSpec;
  }
  if (isNums(v, 4)) return v as [number, number, number, number];
  if (typeof v === "string") {
    const gsap = gsapEasing(v);
    if (gsap) return gsap;
    if (/^\s*(elastic|bounce|steps)/i.test(v)) {
      throw new ToolError(
        `easing "${v}" cannot be one keyframe curve – use several keyframes or a motion graphic script (ease("${v}", x)).`,
      );
    }
  }
  throw new ToolError(
    `easing must be one of ${EASING_PRESETS.join(", ")}, a GSAP name like "power3.out", "expo.inOut", "back.out(1.7)", or a cubic-bezier [x1, y1, x2, y2].`,
  );
}

// ---- Schemas -----------------------------------------------------------------------

const clipIdS = S.str("Clip id from vx_get_project.");
const effectS = S.str(
  'Which parameters: "generator" (own parameters of a text/sticker clip) or an effect ref such as ' +
    '"core.transform", "core.opacity", "core.volume", "core.grade#<instanceId> (or core.grade = first grade layer)", "core.style", "core.mask#<instanceId>".',
);
const easingS: JsonSchema = {
  description:
    'Easing from this keyframe to the next: "linear", "easeIn", "easeOut", "easeInOut", "hold", a GSAP name ("power1…4.in|out|inOut", "sine", "expo", "circ", "back.out(1.7)") or a cubic-bezier [x1, y1, x2, y2]. Default "easeInOut".',
};

// ---- Werkzeuge ---------------------------------------------------------------------

const readTools: AiTool[] = [
  {
    name: "vx_get_project",
    description:
      "Read the open project: format, tracks (top-most video track = top layer; the track marked main is the magnetic main track), clips with start/end and source range in seconds, non-default parameters and keyframes, transitions, markers, playhead and selection.",
    inputSchema: S.obj({}),
    needsEditor: true,
    run: (_args, ctx) =>
      describeProject(ctx.project(), {
        playhead: useTransport.getState().playhead,
        magnetic: useUi.getState().magnetic,
        selectedClips: useUi.getState().selectedClips,
        filePath: useEditor.getState().filePath,
      }),
  },
  {
    name: "vx_list_media",
    description:
      "List the media pool: id, name, path, kind, duration, display size (rotation applied), fps, HDR/bit depth, audio, and whether it is used on the timeline.",
    inputSchema: S.obj({}),
    needsEditor: true,
    run: (_args, ctx) => describeMedia(ctx.project(), usedMediaIds(ctx.project())),
  },
  {
    name: "vx_catalog",
    description:
      'List what VX Studio offers. kind: "effects" (image effects for clips or effect clips), "color" (color effects like core.grade), "transitions", "animations" (in/out/combo presets for clips and text), "textStyles", "textTemplates", "params" (full parameter specs of one effect or generator; needs "effect", e.g. "core.text", "core.transform").',
    inputSchema: S.obj(
      {
        kind: S.str("What to list.", {
          enum: [
            "effects",
            "color",
            "transitions",
            "animations",
            "textStyles",
            "textTemplates",
            "params",
          ],
        }),
        effect: S.str('Effect or generator id for kind "params".'),
      },
      ["kind"],
    ),
    run: (args) => catalog(args),
  },
];

function catalog(args: Args): unknown {
  const kind = str(args, "kind");
  const manifests = Object.values(EFFECT_MANIFESTS);
  switch (kind) {
    case "effects":
      return manifests
        .filter((m) => m.id.startsWith("fx."))
        .map((m) => ({ id: m.id, label: label(m.label), category: m.category }));
    case "color":
      return manifests
        .filter((m) => m.kind === "video-effect" && m.id.startsWith("core."))
        .map((m) => ({ id: m.id, label: label(m.label) }));
    case "transitions":
      return manifests
        .filter((m) => m.kind === "transition")
        .map((m) => ({ id: m.id, label: label(m.label) }));
    case "animations":
      return ANIMATION_PRESETS.map((p) => ({
        id: p.id,
        kind: p.kind,
        group: p.group,
        defaultDuration: p.duration,
      }));
    case "textStyles":
      return TEXT_STYLES.map((s) => ({ id: s.id, label: label(s.label), params: s.params }));
    case "textTemplates":
      return TEXT_TEMPLATES.map((t) => ({
        id: t.id,
        label: label(t.label),
        duration: t.duration,
        params: t.params,
        animation: t.animation,
      }));
    case "params": {
      const m = effectManifest(str(args, "effect"));
      return {
        id: m.id,
        kind: m.kind,
        label: label(m.label),
        params: m.params.map((p) => ({
          name: p.name,
          label: label(p.label),
          type: p.type,
          default: p.default,
          ...(p.min !== undefined ? { min: p.min, max: p.max } : {}),
          ...(p.unit ? { unit: p.unit } : {}),
          ...(p.options ? { options: p.options.map((o) => o.value) } : {}),
          keyframable: p.keyframable,
        })),
        ...(m.id === "core.transform"
          ? {
              note: "position = offset of the layer centre from the frame centre in sequence pixels (x right, y down); scale 1 = fit to frame (text/stickers: 1 = native size); rotation in degrees clockwise.",
            }
          : {}),
        ...(m.id === "core.text"
          ? {
              note: "Sizes are pixels of a 1080 px high frame. Colors are [r, g, b, a] in 0..1. Wrap words in *asterisks* and set highlightOn to highlight them.",
            }
          : {}),
      };
    }
    default:
      throw new ToolError(`Unknown kind "${kind}".`);
  }
}

const formatSchema = {
  aspect: S.str("Common frame format (1080p class).", { enum: Object.keys(ASPECT_PRESETS) }),
  width: S.num("Exact width in pixels (even; with height, instead of aspect)."),
  height: S.num("Exact height in pixels (even), e.g. 3840 × 2160 for 4K UHD."),
  fps: S.num("Frame rate: 23.976, 24, 25, 29.97, 30, 50, 59.94 or 60."),
};

/** Format aus den Argumenten auf Basis von `base`; `null`, wenn nichts angegeben ist. */
function formatArgs(args: Args, base: SequenceSettings): SequenceSettings | null {
  const aspect = optStr(args, "aspect");
  const width = optNum(args, "width");
  const height = optNum(args, "height");
  const rate = optNum(args, "fps");
  if (aspect === undefined && width === undefined && height === undefined && rate === undefined) {
    return null;
  }
  let size = { width: base.width, height: base.height };
  if (aspect !== undefined) {
    if (width !== undefined || height !== undefined) {
      throw new ToolError("Give either aspect or width + height, not both.");
    }
    if (!(aspect in ASPECT_PRESETS)) throw new ToolError(`Unknown aspect "${aspect}".`);
    size = { ...ASPECT_PRESETS[aspect as AspectPreset] };
  } else if (width !== undefined || height !== undefined) {
    if (width === undefined || height === undefined) {
      throw new ToolError("width and height belong together.");
    }
    for (const v of [width, height]) {
      if (!Number.isInteger(v) || v % 2 !== 0 || v < MIN_FRAME_EDGE || v > MAX_FRAME_EDGE) {
        throw new ToolError(
          `width/height must be even whole numbers from ${MIN_FRAME_EDGE} to ${MAX_FRAME_EDGE}.`,
        );
      }
    }
    size = { width, height };
  }
  let frameRate = base.frameRate;
  if (rate !== undefined) {
    const match = FRAME_RATES.find((r) => Math.abs(r.num / r.den - rate) < 0.01);
    if (!match) throw new ToolError(`Unsupported frame rate ${rate}.`);
    frameRate = match;
  }
  return { ...size, frameRate };
}

const projectTools: AiTool[] = [
  {
    name: "vx_new_project",
    description:
      "Create a new empty project and open it. Without a format the sequence takes size and frame rate from the first video clip you add; give aspect or width/height (and fps) when the delivery format is known. Fails if the open project has unsaved changes (ask the user to save first).",
    inputSchema: S.obj({ ...formatSchema, name: S.str("Project name.") }),
    run: (args) => {
      const settings = formatArgs(args, DEFAULT_SETTINGS);
      const inEditor = useUi.getState().view === "editor";
      if (inEditor && selectIsDirty(useEditor.getState())) {
        throw new ToolError("The open project has unsaved changes. Ask the user to save it first.");
      }
      startNewProject(settings ?? undefined, optStr(args, "name"));
      const { project } = useEditor.getState();
      return {
        ok: true,
        projectId: project.id,
        format: project.sequences[project.rootSequenceId].format,
        ...(settings ? {} : { note: "Format follows the first video clip." }),
      };
    },
  },
  {
    name: "vx_set_format",
    description:
      "Change the sequence size (aspect, or exact width + height) and/or frame rate. Clip boundaries snap to the new frame grid.",
    inputSchema: S.obj({ ...formatSchema, group: S.group }),
    needsEditor: true,
    run: (args, ctx) => {
      const seq = ctx.seq();
      const settings = formatArgs(args, seq.format);
      if (!settings) throw new ToolError("Give aspect, width + height or fps.");
      ctx.dispatch(setSequenceSettings(seq.id, settings));
      useUi.getState().setAutoFormat(false);
      return { format: ctx.seq().format };
    },
  },
  {
    name: "vx_import_media",
    description:
      "Import media files by absolute path into the media pool (video, audio, images). Returns new and already present media ids plus failures.",
    inputSchema: S.obj({ paths: S.strList("Absolute file paths.") }, ["paths"]),
    needsEditor: true,
    run: async (args) => {
      const result = await importPaths(strList(args, "paths"), { quiet: true });
      return {
        added: result.added.map((m) => ({ id: m.id, name: m.name, path: m.path })),
        existing: result.existing,
        failures: result.failures,
      };
    },
  },
];

const timelineTools: AiTool[] = [
  {
    name: "vx_add_clip",
    description:
      "Place a media file (or a part of it) on the timeline. Without trackId/overlay, video goes to the magnetic main track (inserted at the nearest clip boundary to `at`, later clips ripple; without `at` it is appended at the end). overlay:true puts it above everything at exactly `at` (B-roll, picture-in-picture), reusing a free overlay track or adding one. Audio files go to an audio track at `at`. A video's own sound is embedded and moves with it.",
    inputSchema: S.obj(
      {
        mediaId: S.str("Media id from vx_list_media."),
        sourceIn: S.num("Start inside the source file, seconds (default 0)."),
        sourceOut: S.num("End inside the source file, seconds (default: file end)."),
        duration: S.num(
          "Length on the timeline in seconds (alternative to sourceOut; images default 5 s).",
        ),
        at: S.time(
          "Timeline position in seconds (default: end of the main track, or the playhead for overlays).",
        ),
        trackId: S.str("Put it on this track if free there."),
        overlay: S.bool("Put video on a track above everything (default false)."),
        group: S.group,
      },
      ["mediaId"],
    ),
    needsEditor: true,
    timeArgs: { at: "timeline" },
    run: (args, ctx) => {
      const seq = ctx.seq();
      const rate = seq.format.frameRate;
      const mediaId = str(args, "mediaId");
      if (!(mediaId in ctx.project().media)) throw new ToolError(`Unknown media "${mediaId}".`);
      const sourceIn = optNum(args, "sourceIn");
      const sourceOut = optNum(args, "sourceOut");
      const length = optNum(args, "duration");
      if (sourceOut !== undefined && sourceOut <= (sourceIn ?? 0)) {
        throw new ToolError("sourceOut must be after sourceIn.");
      }
      const duration =
        sourceOut !== undefined
          ? toFlicks(sourceOut - (sourceIn ?? 0), rate)
          : length !== undefined
            ? toFlicks(length, rate)
            : undefined;
      const overlay = optBool(args, "overlay") ?? false;
      const at = optNum(args, "at");
      const trackId = optStr(args, "trackId") ?? null;
      if (trackId) findTrack(seq, trackId);
      const before = allClipIds(ctx);
      ctx.dispatch(
        insertMediaClip({
          sequenceId: seq.id,
          mediaId,
          trackId,
          at:
            at !== undefined
              ? toFlicks(at, rate)
              : overlay || trackId
                ? useTransport.getState().playhead
                : Infinity,
          magnetic: useUi.getState().magnetic,
          ...(sourceIn !== undefined ? { sourceIn: Math.round(sourceIn * 705_600_000) } : {}),
          ...(duration !== undefined ? { duration } : {}),
          overlay,
          matchFormat: useUi.getState().autoFormat,
        }),
      );
      if (ctx.project().media[mediaId]?.kind === "video") useUi.getState().setAutoFormat(false);
      const added = newClips(ctx, before);
      if (added.length === 0) throw new ToolError("Nothing was inserted (empty range?).");
      return { added };
    },
  },
  {
    name: "vx_trim_clip",
    description:
      "Move a clip's start and/or end edge to an absolute timeline time (seconds). On the magnetic main track the following clips ripple. Limited by the source media.",
    inputSchema: S.obj(
      {
        clipId: clipIdS,
        start: S.num("New start edge, seconds."),
        end: S.num("New end edge, seconds."),
        group: S.group,
      },
      ["clipId"],
    ),
    needsEditor: true,
    run: (args, ctx) => {
      const clipId = str(args, "clipId");
      const rate = ctx.seq().format.frameRate;
      const magnetic = useUi.getState().magnetic;
      const linked = useUi.getState().linked;
      const end = optNum(args, "end");
      const start = optNum(args, "start");
      // Erst das Ende: auf der magnetischen Hauptspur verschiebt Trimmen am Anfang die Position.
      if (end !== undefined) {
        const { clip } = findClip(ctx.seq(), clipId);
        const delta = toFlicks(end, rate) - (clip.start + clip.duration);
        ctx.dispatch(
          trimClip({ sequenceId: ctx.seq().id, clipId, edge: "end", delta, magnetic, linked }),
        );
      }
      if (start !== undefined) {
        const { clip } = findClip(ctx.seq(), clipId);
        const delta = toFlicks(start, rate) - clip.start;
        ctx.dispatch(
          trimClip({ sequenceId: ctx.seq().id, clipId, edge: "start", delta, magnetic, linked }),
        );
      }
      return clipInfo(ctx, clipId);
    },
  },
  {
    name: "vx_split",
    description:
      "Cut clips at a timeline time. Without clipIds the main-track clip under that time is cut. Linked/embedded audio is cut too. Returns the new right-hand pieces.",
    inputSchema: S.obj(
      { time: S.time("Seconds."), clipIds: S.strList("Clips to cut (optional)."), group: S.group },
      ["time"],
    ),
    needsEditor: true,
    timeArgs: { time: "timeline" },
    run: (args, ctx) => {
      const before = allClipIds(ctx);
      const ids = args.clipIds === undefined ? [] : strList(args, "clipIds");
      const seq = ctx.seq();
      ctx.dispatch(
        splitClips(
          seq.id,
          ids,
          toFlicks(num(args, "time"), seq.format.frameRate),
          useUi.getState().linked,
        ),
      );
      return { added: newClips(ctx, before) };
    },
  },
  {
    name: "vx_move_clip",
    description:
      "Move a clip (with its linked audio) to a new start time and optionally another track of the same kind, or onto a NEW track directly above/below a given one. On the magnetic main track only the order matters (clips stay gap-free). If the target is occupied at that time, the clip lands on the next free track – check trackId in the result.",
    inputSchema: S.obj(
      {
        clipId: clipIdS,
        start: S.time("New start, seconds."),
        trackId: S.str("Target track (optional)."),
        newTrack: S.str("Create a new track above/below trackId (default: the clip's track).", {
          enum: ["above", "below"],
        }),
        group: S.group,
      },
      ["clipId", "start"],
    ),
    needsEditor: true,
    timeArgs: { start: "timeline" },
    run: (args, ctx) => {
      const seq = ctx.seq();
      const clipId = str(args, "clipId");
      const { clip } = findClip(seq, clipId);
      const trackId = optStr(args, "trackId") ?? null;
      if (trackId) findTrack(seq, trackId);
      const place = optStr(args, "newTrack");
      if (place !== undefined && place !== "above" && place !== "below") {
        throw new ToolError('"newTrack" must be "above" or "below".');
      }
      const ownTrack = findClip(seq, clipId).track;
      ctx.dispatch(
        moveClips({
          sequenceId: seq.id,
          clipIds: withLinked(seq, [clipId], useUi.getState().linked),
          primaryId: clipId,
          delta: toFlicks(num(args, "start"), seq.format.frameRate) - clip.start,
          targetTrackId: place ? null : trackId,
          newTrackAt: place
            ? newTrackIndex(ctx.project(), trackId ?? ownTrack.id, place)
            : undefined,
          magnetic: useUi.getState().magnetic,
        }),
      );
      return clipInfo(ctx, clipId);
    },
  },
  {
    name: "vx_delete_clips",
    description:
      "Delete clips (with linked audio). ripple:true closes the gap on their tracks; the magnetic main track always closes gaps.",
    inputSchema: S.obj(
      {
        clipIds: S.strList("Clips to delete."),
        ripple: S.bool("Close gaps (default false)."),
        group: S.group,
      },
      ["clipIds"],
    ),
    needsEditor: true,
    run: (args, ctx) => {
      const ids = strList(args, "clipIds");
      for (const id of ids) findClip(ctx.seq(), id);
      ctx.dispatch(
        deleteClips(
          ctx.seq().id,
          ids,
          optBool(args, "ripple") ?? false,
          useUi.getState().magnetic,
          useUi.getState().linked,
        ),
      );
      return { duration: sec(sequenceDuration(ctx.seq())) };
    },
  },
  {
    name: "vx_set_speed",
    description:
      "Set a constant playback speed (0.1–100) for clips; their length changes accordingly.",
    inputSchema: S.obj(
      {
        clipIds: S.strList("Clips."),
        speed: S.num("1 = normal, 2 = twice as fast."),
        group: S.group,
      },
      ["clipIds", "speed"],
    ),
    needsEditor: true,
    run: (args, ctx) => {
      const ids = strList(args, "clipIds");
      for (const id of ids) findClip(ctx.seq(), id);
      ctx.dispatch(setClipSpeed(ctx.seq().id, ids, num(args, "speed"), useUi.getState().magnetic));
      return ids.map((id) => clipInfo(ctx, id));
    },
  },
];

const graphicsTools: AiTool[] = [
  {
    name: "vx_add_text",
    description:
      "Add a text clip (top layer, never on the main track). Start from a style or template (vx_catalog) and override any core.text parameter in `params` (size in px of a 1080 px high frame, colors [r,g,b,a] 0..1). Position/scale go through vx_set_params with effect core.transform.",
    inputSchema: S.obj(
      {
        text: S.str("The text (\\n for line breaks; *word* + highlightOn highlights)."),
        start: S.time("Seconds (default playhead)."),
        duration: S.num("Seconds (default 3, or the template length)."),
        style: S.str("Text style id (vx_catalog textStyles)."),
        template: S.str("Text template id (vx_catalog textTemplates); includes animation."),
        params: S.any("Overrides of core.text parameters, e.g. {size: 96, color: [1,1,1,1]}."),
        group: S.group,
      },
      ["text"],
    ),
    needsEditor: true,
    timeArgs: { start: "timeline" },
    run: (args, ctx) => {
      const seq = ctx.seq();
      const rate = seq.format.frameRate;
      const templateId = optStr(args, "template");
      const styleId = optStr(args, "style");
      const template = templateId ? TEXT_TEMPLATES.find((t) => t.id === templateId) : undefined;
      if (templateId && !template) throw new ToolError(`Unknown text template "${templateId}".`);
      const style = styleId ? TEXT_STYLES.find((s) => s.id === styleId) : undefined;
      if (styleId && !style) throw new ToolError(`Unknown text style "${styleId}".`);
      const values: Record<string, ParamValue> = { ...style?.params, ...template?.params };
      const overrides = args.params === undefined ? {} : obj(args, "params");
      for (const [name, v] of Object.entries(overrides)) {
        values[name] = checkValue(specOf("core.text", name), v);
      }
      values.text = str(args, "text");
      const extra = [];
      if (template?.animation) {
        const anim = newEffectInstance(ANIMATION_EFFECT);
        for (const [k, v] of Object.entries(template.animation)) anim.params[k] = { value: v };
        extra.push(anim);
      }
      const start = optNum(args, "start");
      const id = newId("c");
      ctx.dispatch(
        insertTextClip(
          seq.id,
          start !== undefined ? toFlicks(start, rate) : useTransport.getState().playhead,
          toFlicks(optNum(args, "duration") ?? template?.duration ?? 3, rate),
          id,
          values,
          extra,
        ),
      );
      return clipInfo(ctx, id);
    },
  },
  {
    name: "vx_set_params",
    description:
      'Set fixed parameter values on a clip. effect "generator" = the clip\'s own parameters (text content, font, colors …); otherwise an effect ref (core.transform: position/scale/rotation/crop; core.opacity; core.volume: gainDb/fadeIn/fadeOut; core.grade: color grade layer (basic correction; prefer vx_color_set) — created on first use; core.style on video/image clips: radius, borderWidth, borderColor [r,g,b,a], shadowOpacity 0…1, shadowColor, shadowBlur, shadowOffset [x, y] — sizes in px of a 1080 px high frame, created on first use). Animated parameters must be changed with vx_set_keyframes.',
    inputSchema: S.obj(
      {
        clipId: clipIdS,
        effect: effectS,
        values: S.any('Parameter values, e.g. {"position": [0, -400], "scale": 1.2}.'),
        group: S.group,
      },
      ["clipId", "effect", "values"],
    ),
    needsEditor: true,
    run: (args, ctx) => {
      const seq = ctx.seq();
      const clipId = str(args, "clipId");
      const effect = str(args, "effect");
      const { clip } = findClip(seq, clipId);
      const values: Record<string, ParamValue> = {};
      for (const [name, v] of Object.entries(obj(args, "values"))) {
        values[name] = checkValue(specFor(clip, effect, name), v);
      }
      ctx.dispatch(
        effect === "generator"
          ? setGeneratorParams(seq.id, clipId, values)
          : setClipParams(seq.id, clipId, effect, values),
      );
      return clipInfo(ctx, clipId);
    },
  },
  {
    name: "vx_set_keyframes",
    description:
      "Animate one parameter: replaces all its keyframes. Times are seconds from the clip start. An empty list removes the animation (optionally with a fixed `value`). Use this for motion: e.g. core.transform position/scale/rotation, core.opacity opacity, text size/color.",
    inputSchema: S.obj(
      {
        clipId: clipIdS,
        effect: effectS,
        param: S.str("Parameter name, e.g. position."),
        keyframes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              time: S.num("Seconds from the clip start."),
              value: S.any("Value at that time."),
              easing: easingS,
            },
            required: ["time", "value"],
          },
        },
        value: S.any("Fixed value when removing the animation (optional)."),
        group: S.group,
      },
      ["clipId", "effect", "param", "keyframes"],
    ),
    needsEditor: true,
    run: (args, ctx) => {
      const seq = ctx.seq();
      const clipId = str(args, "clipId");
      const effect = str(args, "effect");
      const name = str(args, "param");
      const { clip } = findClip(seq, clipId);
      const spec = specFor(clip, effect, name);
      if (!spec.keyframable) throw new ToolError(`Parameter "${name}" cannot be animated.`);
      if (!Array.isArray(args.keyframes)) throw new ToolError('"keyframes" must be a list.');
      const keyframes: Keyframe<ParamValue>[] = (args.keyframes as Args[]).map((k) => {
        const time = num(k, "time");
        if (time < 0 || time > sec(clip.duration) + 0.001) {
          throw new ToolError(
            `Keyframe time ${time} is outside the clip (0..${sec(clip.duration)}).`,
          );
        }
        // Keyframes an Mediaclips stehen in Quellzeit (bleiben beim Trimmen am Bild).
        const local = toFlicks(time, seq.format.frameRate);
        return makeKeyframe(
          clipSourceAt(clip, local),
          checkValue(spec, k.value),
          checkEasing(k.easing),
        );
      });
      const value = args.value === undefined ? undefined : checkValue(spec, args.value);
      ctx.dispatch(setParamKeyframes(seq.id, clipId, effect, name, keyframes, value));
      return clipInfo(ctx, clipId);
    },
  },
  {
    name: "vx_set_animation",
    description:
      'Apply in/out/combo animation presets (vx_catalog animations) to video, image, text or sticker clips. "" removes one. combo excludes in/out and vice versa. Durations in seconds.',
    inputSchema: S.obj(
      {
        clipIds: S.strList("Clips."),
        in: S.str("Preset id of kind in."),
        out: S.str("Preset id of kind out."),
        combo: S.str("Preset id of kind combo."),
        inDuration: S.num("Seconds."),
        outDuration: S.num("Seconds."),
        comboDuration: S.num("Seconds."),
        group: S.group,
      },
      ["clipIds"],
    ),
    needsEditor: true,
    run: (args, ctx) => {
      const seq = ctx.seq();
      const ids = strList(args, "clipIds");
      for (const id of ids) findClip(seq, id);
      for (const kind of ["in", "out", "combo"] as const) {
        const preset = optStr(args, kind);
        if (preset === undefined) continue;
        if (preset !== "" && !ANIMATION_PRESETS.some((p) => p.id === preset && p.kind === kind)) {
          throw new ToolError(`Unknown ${kind} animation "${preset}".`);
        }
        ctx.dispatch(setAnimation(seq.id, ids, kind, preset));
      }
      for (const key of ["inDuration", "outDuration", "comboDuration"]) {
        const d = optNum(args, key);
        if (d === undefined) continue;
        for (const id of ids) {
          if (findClip(ctx.seq(), id).clip.effects.some((e) => e.effectId === ANIMATION_EFFECT)) {
            ctx.dispatch(setClipParams(seq.id, id, ANIMATION_EFFECT, { [key]: Math.max(0.05, d) }));
          }
        }
      }
      return ids.map((id) => clipInfo(ctx, id));
    },
  },
  {
    name: "vx_set_transition",
    description:
      'Put a transition (vx_catalog transitions, e.g. "gl.fade") on the cut after a clip, i.e. between it and the clip that directly follows on the same track. transition "none" removes it.',
    inputSchema: S.obj(
      {
        fromClipId: S.str("The clip before the cut."),
        transition: S.str('Transition id or "none".'),
        duration: S.num("Seconds (default 0.5, limited by both clips)."),
        group: S.group,
      },
      ["fromClipId", "transition"],
    ),
    needsEditor: true,
    run: (args, ctx) => {
      const seq = ctx.seq();
      const fromId = str(args, "fromClipId");
      const { clip, track } = findClip(seq, fromId);
      const next = track.clips.find((c) => c.start === clip.start + clip.duration);
      const transition = str(args, "transition");
      const existing = track.transitions.find((t) => t.fromClipId === fromId);
      if (transition === "none") {
        if (existing) ctx.dispatch(removeTransition(seq.id, existing.id));
        return { removed: existing !== undefined };
      }
      if (!next) throw new ToolError(`No clip directly follows "${fromId}" on its track.`);
      if (EFFECT_MANIFESTS[transition]?.kind !== "transition") {
        throw new ToolError(`Unknown transition "${transition}".`);
      }
      // Dauer ändert setTransition bei einem vorhandenen Übergang nicht: dann neu anlegen.
      if (existing) ctx.dispatch(removeTransition(seq.id, existing.id));
      const duration = optNum(args, "duration");
      ctx.dispatch(
        setTransition(
          seq.id,
          track.id,
          fromId,
          next.id,
          transition,
          duration !== undefined ? toFlicks(duration, seq.format.frameRate) : undefined,
        ),
      );
      const tr = ctx
        .seq()
        .tracks.find((t) => t.id === track.id)
        ?.transitions.find((t) => t.fromClipId === fromId);
      return tr ? { id: tr.id, from: fromId, to: next.id, duration: sec(tr.duration) } : null;
    },
  },
  {
    name: "vx_add_effect",
    description:
      'Apply an image effect (vx_catalog effects, ids "fx.*"). With clipIds it is added to those video/image clips only. Without clipIds an effect clip is created at start/duration that affects everything below it. effect "core.mask" adds a mask to each clip in clipIds (shape split|filmstrip|circle|rect|pen; values: position [x, y] offset from the layer centre as share of the layer (-2…2), size [w, h] as share of the layer (0…4), rotation in degrees, feather 0…1, roundness 0…1, invert true|false, mode add|subtract|intersect, target clip|color — color = color grading only inside the mask). Change it later with vx_set_params / vx_set_keyframes on the returned ref "core.mask#<id>".',
    inputSchema: S.obj(
      {
        effect: S.str("Effect id, e.g. fx.glitch or core.mask."),
        clipIds: S.strList("Video/image clips (optional; required for core.mask)."),
        shape: S.str("core.mask only: mask shape (default rect)."),
        values: S.any("core.mask only: initial parameter values."),
        start: S.time("Effect clip start, seconds (default playhead)."),
        duration: S.num("Effect clip length, seconds (default 3)."),
        group: S.group,
      },
      ["effect"],
    ),
    needsEditor: true,
    timeArgs: { start: "timeline" },
    run: (args, ctx) => {
      const seq = ctx.seq();
      const effect = str(args, "effect");
      if (effect === MASK_EFFECT) return addMasks(args, ctx);
      if (!effect.startsWith("fx.") || !(effect in EFFECT_MANIFESTS)) {
        throw new ToolError(`Unknown image effect "${effect}".`);
      }
      if (args.clipIds !== undefined) {
        const ids = strList(args, "clipIds");
        for (const id of ids) findClip(seq, id);
        ctx.dispatch(addClipEffect(seq.id, ids, effect));
        return ids.map((id) => clipInfo(ctx, id));
      }
      const rate = seq.format.frameRate;
      const start = optNum(args, "start");
      const id = newId("c");
      ctx.dispatch(
        insertEffectClip(
          seq.id,
          start !== undefined ? toFlicks(start, rate) : useTransport.getState().playhead,
          toFlicks(optNum(args, "duration") ?? 3, rate),
          id,
          effect,
        ),
      );
      return clipInfo(ctx, id);
    },
  },
];

/** `vx_add_effect {effect:"core.mask"}`: je Clip eine neue Maske, Antwort mit den Bezügen. */
function addMasks(args: Args, ctx: ToolContext): unknown {
  const seq = ctx.seq();
  if (args.clipIds === undefined) throw new ToolError("core.mask needs clipIds.");
  const shape = (optStr(args, "shape") ?? "rect") as MaskShape;
  if (!MASK_SHAPES.includes(shape)) {
    throw new ToolError(`shape must be one of ${MASK_SHAPES.join(", ")}.`);
  }
  const extra = args.values === undefined ? {} : obj(args, "values");
  const target = extra.target === "color" ? "color" : "clip";
  const refs: { clipId: string; ref: string }[] = [];
  for (const id of strList(args, "clipIds")) {
    const { clip } = findClip(seq, id);
    if (clipMasks(clip, target).length >= MAX_MASKS) {
      throw new ToolError(`${id} already has ${MAX_MASKS} masks.`);
    }
    const mask = newMask(shape, layerAspect(seq, clip, ctx.project().media), target);
    for (const [name, v] of Object.entries(extra)) {
      mask.params[name] = { value: checkValue(specOf(MASK_EFFECT, name), v) };
    }
    ctx.dispatch(addMask(seq.id, id, mask));
    refs.push({ clipId: id, ref: `${MASK_EFFECT}#${mask.id}` });
  }
  return refs;
}

const controlTools: AiTool[] = [
  {
    name: "vx_undo",
    description: "Undo the last step(s) in the editor (same as Ctrl+Z).",
    inputSchema: S.obj({ steps: S.num("How many steps (default 1).") }),
    needsEditor: true,
    run: (args) => {
      const steps = Math.max(1, Math.min(50, Math.round(optNum(args, "steps") ?? 1)));
      for (let i = 0; i < steps; i++) useEditor.getState().undo();
      return { remainingUndoSteps: useEditor.getState().history.past.length };
    },
  },
  {
    name: "vx_redo",
    description: "Redo undone step(s).",
    inputSchema: S.obj({ steps: S.num("How many steps (default 1).") }),
    needsEditor: true,
    run: (args) => {
      const steps = Math.max(1, Math.min(50, Math.round(optNum(args, "steps") ?? 1)));
      for (let i = 0; i < steps; i++) useEditor.getState().redo();
      return { redoSteps: useEditor.getState().history.future.length };
    },
  },
  {
    name: "vx_seek",
    description: "Move the playhead (the user sees that frame in the player).",
    inputSchema: S.obj({ time: S.time("Seconds.") }, ["time"]),
    needsEditor: true,
    timeArgs: { time: "timeline" },
    run: (args, ctx) => {
      useTransport
        .getState()
        .setPlayhead(toFlicks(Math.max(0, num(args, "time")), ctx.seq().format.frameRate));
      return { playhead: sec(useTransport.getState().playhead) };
    },
  },
  {
    name: "vx_select",
    description: "Select clips in the timeline so the user sees them in the inspector.",
    inputSchema: S.obj({ clipIds: S.strList("Clips (empty list clears).") }, ["clipIds"]),
    needsEditor: true,
    run: (args, ctx) => {
      const ids =
        Array.isArray(args.clipIds) && args.clipIds.length === 0 ? [] : strList(args, "clipIds");
      for (const id of ids) findClip(ctx.seq(), id);
      useUi.getState().setSelectedClips(withLinked(ctx.seq(), ids, useUi.getState().linked));
      return { selected: useUi.getState().selectedClips };
    },
  },
];

export const BASE_TOOLS: AiTool[] = [
  ...readTools,
  ...projectTools,
  ...timelineTools,
  ...graphicsTools,
  ...controlTools,
];
