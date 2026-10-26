import type { Clip, EffectInstance, MediaAsset, ParamValue } from "@vx/shared-types";
import {
  GRADE_EFFECT,
  addGradeLayer,
  canHoldGrade,
  editedParams,
  gradeLayers,
  moveGradeLayer,
  removeGradeLayer,
} from "../editor/commands/grade";
import { setClipParams } from "../editor/commands/params";
import { autoValues, gradeRefOf, pipetteValues, upgradeValues } from "../editor/grade-actions";
import { newId } from "../editor/new-project";
import { useTransport } from "../editor/transport";
import { EFFECT_MANIFESTS, effectRef } from "../engine/effects";
import { summarizeStats } from "../engine/scope-math";
import { requestScopeStats } from "../engine/scopes";
import {
  findClip,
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
  type ToolContext,
} from "./tool";

/**
 * Farb-Workspace für Claude (docs/PLAN-farbe.md, Phase 1): Grade-Ebenen lesen und setzen,
 * Auto-Vorschlag, Pipetten. Werte immer in Modell-Einheiten des Manifests `core.grade`; alles
 * bleibt editierbar (keine versteckten Zustände). Messen geht über die laufende Vorschau.
 */

/** Kurzbeschreibung der Parameter für Claude (aus dem Manifest). */
function paramDocs(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of EFFECT_MANIFESTS[GRADE_EFFECT]?.params ?? []) {
    if (p.name === "name") continue;
    const range = p.min !== undefined && p.max !== undefined ? ` ${p.min}…${p.max}` : "";
    const opts = p.options ? ` one of ${p.options.map((o) => o.value).join("|")}` : "";
    out[p.name] = `${p.type}${range}${opts}, default ${JSON.stringify(p.default)}`;
  }
  return out;
}

function gradeClip(ctx: ToolContext, clipId: string): Clip {
  const { clip } = findClip(ctx.seq(), clipId);
  if (!canHoldGrade(clip)) {
    throw new ToolError(`${clipId} cannot hold a color grade (video, image or adjustment clips).`);
  }
  return clip;
}

function layerOf(clip: Clip, layerId: string | undefined): EffectInstance | undefined {
  const layers = gradeLayers(clip);
  if (layerId === undefined) return layers[0];
  const found = layers.find((e) => e.id === layerId);
  if (!found) throw new ToolError(`Clip ${clip.id} has no grade layer "${layerId}".`);
  return found;
}

function describeLayer(e: EffectInstance, i: number) {
  const edited = Object.fromEntries(
    editedParams(e).map((name) => {
      const p = e.params[name];
      return [name, (p.keyframes?.length ?? 0) > 0 ? { animated: p.keyframes?.length } : p.value];
    }),
  );
  const name = e.params.name?.value;
  return {
    layerId: e.id,
    name: typeof name === "string" && name !== "" ? name : `Layer ${i + 1}`,
    enabled: e.enabled,
    process: e.params.process?.value ?? "v2",
    edited,
  };
}

/** Werte prüfen (Name, Typ) und auf die Manifest-Grenzen klemmen. */
function checkValues(values: Args): Record<string, ParamValue> {
  const specs = EFFECT_MANIFESTS[GRADE_EFFECT]?.params ?? [];
  const out: Record<string, ParamValue> = {};
  for (const [name, raw] of Object.entries(values)) {
    const spec = specs.find((p) => p.name === name);
    if (!spec) {
      throw new ToolError(
        `Unknown grade value "${name}". Known: ${specs.map((p) => p.name).join(", ")}.`,
      );
    }
    if (spec.type === "number") {
      if (typeof raw !== "number" || !Number.isFinite(raw)) {
        throw new ToolError(`"${name}" must be a number.`);
      }
      out[name] = Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, raw));
    } else if (spec.type === "bool") {
      if (typeof raw !== "boolean") throw new ToolError(`"${name}" must be true or false.`);
      out[name] = raw;
    } else if (spec.type === "color") {
      if (!Array.isArray(raw) || raw.length < 3 || !raw.every((x) => typeof x === "number")) {
        throw new ToolError(`"${name}" must be [r, g, b] (linear 0…1).`);
      }
      const c = raw as number[];
      out[name] = [c[0], c[1], c[2], c[3] ?? 1];
    } else if (spec.type === "text") {
      if (typeof raw !== "string") throw new ToolError(`"${name}" must be a string.`);
      if (spec.options && !spec.options.some((o) => o.value === raw)) {
        throw new ToolError(
          `"${name}" must be one of ${spec.options.map((o) => o.value).join(", ")}.`,
        );
      }
      out[name] = raw;
    }
  }
  return out;
}

/** Abspielkopf in den Clip setzen (Messungen lesen das Bild dort), Sekunden ab Clipanfang. */
function moveIntoClip(ctx: ToolContext, clip: Clip, at: number | undefined): void {
  const rate = ctx.seq().format.frameRate;
  const offset = at === undefined ? clip.duration / 2 : toFlicks(at, rate);
  const t = clip.start + Math.min(Math.max(0, offset), Math.max(0, clip.duration - 1));
  useTransport.getState().setPlayhead(t);
}

function displaySize(ctx: ToolContext, clip: Clip): [number, number] {
  if (clip.type !== "media") throw new ToolError("Eyedroppers measure video or image clips.");
  const v = (ctx.project().media[clip.mediaId] as MediaAsset | undefined)?.info.video;
  if (!v) throw new ToolError("This clip has no picture.");
  const turned = v.rotation === 90 || v.rotation === 270;
  return turned ? [v.height, v.width] : [v.width, v.height];
}

const NOT_MEASURABLE =
  "Could not measure the picture: the clip must be visible in the player (VX window open, editor view, preview working).";

export const COLOR_TOOLS: AiTool[] = [
  {
    name: "vx_color_get",
    description:
      'Read the color grade of a clip: its grade layers (core.grade instances, applied in this order) with all values that differ from the defaults, plus the parameter list with ranges. Model units: temperature/tint/contrast/highlights/shadows/whites/blacks/brightness/saturation/fade/clarity/vignette −1…1 (0 = neutral, UI shows ×100), exposure in stops (EV), mix 0…1, blackPoint/whitePoint linear [r, g, b, 1]. Process "v1" = legacy "Adjust" math (migrated projects).',
    inputSchema: S.obj({ clipId: S.str("Video, image or adjustment clip.") }, ["clipId"]),
    needsEditor: true,
    run: (args, ctx) => {
      const clip = gradeClip(ctx, str(args, "clipId"));
      return {
        clipId: clip.id,
        layers: gradeLayers(clip).map(describeLayer),
        otherColorEffects: clip.effects
          .filter((e) =>
            ["core.colorspace", "core.curves", "core.wheels", "core.hsl", "core.lut"].includes(
              e.effectId,
            ),
          )
          .map((e) => ({ effect: e.effectId, enabled: e.enabled })),
        colorManagement: ctx.project().colorManagement,
        params: paramDocs(),
      };
    },
  },
  {
    name: "vx_color_set",
    description:
      'Set fixed values on a grade layer of one or more clips (one undo step). Without layerId the first layer is used (created on first use); newLayer adds a layer with that name and sets the values there. reset: back to defaults before applying values. Animated values must be changed with vx_set_keyframes (effect "core.grade#<layerId>"). Whites/blacks act before contrast/highlights/shadows. Check the result with vx_render_frames.',
    inputSchema: S.obj(
      {
        clipIds: S.strList("Clips to grade (same values on all)."),
        layerId: S.str("Grade layer (from vx_color_get). Only with a single clip."),
        newLayer: S.str("Create a new layer with this name and set the values there."),
        values: { type: "object", description: "Name → value, see vx_color_get params." },
        enabled: S.bool("Switch the layer on/off."),
        reset: S.bool("Reset the layer to defaults first (keeps name and process)."),
        upgradeProcess: S.bool('Convert a legacy "v1" layer to the current process.'),
        group: S.group,
      },
      ["clipIds"],
    ),
    needsEditor: true,
    run: (args, ctx) => {
      const clipIds = strList(args, "clipIds");
      const layerId = optStr(args, "layerId");
      if (layerId && clipIds.length > 1) throw new ToolError("layerId works with a single clip.");
      const values = args.values === undefined ? {} : checkValues(obj(args, "values"));
      const newLayer = optStr(args, "newLayer");
      const seqId = ctx.seq().id;
      const results = clipIds.map((clipId) => {
        let clip = gradeClip(ctx, clipId);
        let layer = layerOf(clip, layerId);
        if (newLayer !== undefined) {
          const id = newId("e");
          ctx.dispatch(addGradeLayer(seqId, clip.id, id));
          clip = gradeClip(ctx, clipId);
          layer = layerOf(clip, id);
          values.name = newLayer;
        }
        if (layer && optBool(args, "reset")) {
          const keep = {
            name: layer.params.name?.value ?? "",
            process: layer.params.process?.value ?? "v2",
          };
          const defaults = Object.fromEntries(
            (EFFECT_MANIFESTS[GRADE_EFFECT]?.params ?? []).map((p) => [p.name, p.default]),
          );
          ctx.dispatch(setClipParams(seqId, clip.id, gradeRefOf(layer), { ...defaults, ...keep }));
        }
        if (layer && optBool(args, "upgradeProcess")) {
          const up = upgradeValues(layer);
          if (up) ctx.dispatch(setClipParams(seqId, clip.id, gradeRefOf(layer), up));
        }
        const animated = Object.keys(values).filter(
          (n) => (layer?.params[n]?.keyframes?.length ?? 0) > 0,
        );
        if (animated.length > 0) {
          throw new ToolError(
            `Animated on ${clip.id}: ${animated.join(", ")} – use vx_set_keyframes.`,
          );
        }
        if (Object.keys(values).length > 0) {
          ctx.dispatch(setClipParams(seqId, clip.id, gradeRefOf(layer), values));
        }
        const enabled = optBool(args, "enabled");
        clip = gradeClip(ctx, clipId);
        layer = layer ? layerOf(clip, layer.id) : gradeLayers(clip)[0];
        if (enabled !== undefined && layer) {
          const id = layer.id;
          ctx.dispatch({
            labelKey: "commands.toggleEffect",
            apply(draft) {
              for (const track of draft.sequences[seqId]?.tracks ?? []) {
                const e = track.clips
                  .find((c) => c.id === clipId)
                  ?.effects.find((x) => x.id === id);
                if (e) e.enabled = enabled;
              }
            },
          });
        }
        const after = gradeClip(ctx, clipId);
        return { clipId, layers: gradeLayers(after).map(describeLayer) };
      });
      return { clips: results };
    },
  },
  {
    name: "vx_color_layer",
    description:
      "Add, remove or reorder grade layers of a clip (layers apply top to bottom, each one on the result of the previous).",
    inputSchema: S.obj(
      {
        clipId: S.str("Clip."),
        action: { type: "string", enum: ["add", "remove", "moveUp", "moveDown"] },
        layerId: S.str("Layer for remove/move."),
        name: S.str("Name of a new layer."),
        group: S.group,
      },
      ["clipId", "action"],
    ),
    needsEditor: true,
    run: (args, ctx) => {
      const clip = gradeClip(ctx, str(args, "clipId"));
      const seqId = ctx.seq().id;
      const action = str(args, "action");
      if (action === "add") {
        const id = newId("e");
        if (gradeLayers(clip).length === 0) ctx.dispatch(addGradeLayer(seqId, clip.id, newId("e")));
        ctx.dispatch(addGradeLayer(seqId, clip.id, id));
        const name = optStr(args, "name");
        if (name)
          ctx.dispatch(setClipParams(seqId, clip.id, effectRef(GRADE_EFFECT, id), { name }));
      } else {
        const layer = layerOf(clip, str(args, "layerId"));
        if (!layer) throw new ToolError("No layer.");
        if (action === "remove") ctx.dispatch(removeGradeLayer(seqId, clip.id, layer.id));
        else if (action === "moveUp" || action === "moveDown") {
          ctx.dispatch(moveGradeLayer(seqId, clip.id, layer.id, action === "moveUp" ? -1 : 1));
        } else throw new ToolError(`Unknown action "${action}".`);
      }
      return { clipId: clip.id, layers: gradeLayers(gradeClip(ctx, clip.id)).map(describeLayer) };
    },
  },
  {
    name: "vx_color_auto",
    description:
      "One-time automatic suggestion for a grade layer: white balance (gray world over the midtones), exposure toward middle gray, whites and blacks so 0.5 % / 99.5 % of the pixels reach the edges. Measures the picture BEFORE the layer at the given moment (moves the playhead there). Sets editable values (one undo step) and returns them – refine afterwards with vx_color_set.",
    inputSchema: S.obj(
      {
        clipId: S.str("Video or image clip."),
        layerId: S.str("Grade layer (default: first)."),
        at: S.num("Seconds from the clip start to measure (default: middle of the clip)."),
        apply: S.bool("Set the values (default true); false = only return the suggestion."),
      },
      ["clipId"],
    ),
    needsEditor: true,
    run: async (args, ctx) => {
      const clip = gradeClip(ctx, str(args, "clipId"));
      const layer = layerOf(clip, optStr(args, "layerId"));
      moveIntoClip(ctx, clip, optNum(args, "at"));
      const values = await autoValues(clip, layer);
      if (!values) throw new ToolError(NOT_MEASURABLE);
      if (optBool(args, "apply") ?? true) {
        ctx.dispatch(setClipParams(ctx.seq().id, clip.id, gradeRefOf(layer), values));
      }
      return { clipId: clip.id, measuredAt: sec(useTransport.getState().playhead), values };
    },
  },
  {
    name: "vx_color_pick",
    description:
      'Eyedropper on a grade layer: "whiteBalance" sets temperature/tint so the picked spot becomes neutral gray; "blackPoint"/"whitePoint" map the picked color to black/white per channel. point = [x, y] in SOURCE pixels of the picture as displayed (vx_list_media width/height); radius averages (2r+1)² pixels (default 2 = 5×5). Measures BEFORE the layer.',
    inputSchema: S.obj(
      {
        clipId: S.str("Video or image clip."),
        kind: { type: "string", enum: ["whiteBalance", "blackPoint", "whitePoint"] },
        point: { type: "array", items: { type: "number" }, description: "[x, y] source pixels." },
        radius: S.num("Average radius in pixels (default 2)."),
        layerId: S.str("Grade layer (default: first)."),
        at: S.num("Seconds from the clip start (default: middle of the clip)."),
      },
      ["clipId", "kind", "point"],
    ),
    needsEditor: true,
    run: async (args, ctx) => {
      const clip = gradeClip(ctx, str(args, "clipId"));
      const layer = layerOf(clip, optStr(args, "layerId"));
      const kind = str(args, "kind");
      const target =
        kind === "whiteBalance"
          ? "grade-wb"
          : kind === "blackPoint"
            ? "grade-black"
            : kind === "whitePoint"
              ? "grade-white"
              : null;
      if (!target)
        throw new ToolError('kind must be "whiteBalance", "blackPoint" or "whitePoint".');
      const p = args.point;
      if (!Array.isArray(p) || p.length !== 2 || !p.every((x) => typeof x === "number")) {
        throw new ToolError('"point" must be [x, y] in source pixels.');
      }
      const [w, h] = displaySize(ctx, clip);
      const [x, y] = p as number[];
      if (x < 0 || y < 0 || x > w || y > h)
        throw new ToolError(`point is outside the picture (${w}×${h}).`);
      if (layer?.params.process?.value === "v1" && target === "grade-wb") {
        throw new ToolError(
          'This layer uses the legacy process "v1" – call vx_color_set with upgradeProcess first.',
        );
      }
      moveIntoClip(ctx, clip, optNum(args, "at"));
      const values = await pipetteValues(
        clip,
        layer,
        target,
        [x / w, y / h],
        Math.round(optNum(args, "radius") ?? 2),
      );
      if (!values) throw new ToolError(NOT_MEASURABLE);
      ctx.dispatch(setClipParams(ctx.seq().id, clip.id, gradeRefOf(layer), values));
      return { clipId: clip.id, values };
    },
  },
  {
    name: "vx_scopes",
    description:
      'Scope readings of the finished sequence picture (as it is output, Rec.709 encoded; levels in IRE 0–100, shares in %): luma mean and percentiles p1/p5/p50/p95/p99, clipped shadows/highlights per channel, values outside 0–100 before output clipping, R/G/B means overall and per tonal range (shadows < 33, midtones, highlights > 66 IRE) with balance R−G / B−G (positive B−G = too blue, negative R−G = too green), saturation (100 = vectorscope edge) and the hue of saturated pixels near the skin-tone line (123°; offsetDeg > 0 = toward yellow/green, < 0 = toward red/magenta). source "before" = without color correction (grade layers, wheels, curves, HSL, LUT). Moves the playhead. Guide values: blacks p1 ≥ 0, highlights p99 ≤ 100 for web, skin within ±5° of the line, neutral areas balance ≈ 0.',
    inputSchema: S.obj(
      {
        at: S.time("Timeline seconds to measure (default: playhead)."),
        clipId: S.str("Measure the middle of this clip instead (or `at` seconds from its start)."),
        source: { type: "string", enum: ["after", "before"], description: "Default after." },
      },
      [],
    ),
    timeArgs: { at: "timeline" },
    needsEditor: true,
    run: async (args, ctx) => {
      const clipId = optStr(args, "clipId");
      const at = optNum(args, "at");
      if (clipId) {
        moveIntoClip(ctx, findClip(ctx.seq(), clipId).clip, at);
      } else if (at !== undefined) {
        useTransport.getState().setPlayhead(toFlicks(at, ctx.seq().format.frameRate));
      }
      const source = optStr(args, "source") === "before" ? "before" : "after";
      const time = useTransport.getState().playhead;
      const stats = await requestScopeStats({ source, time });
      if (!stats) {
        throw new ToolError(
          "Could not measure: the player must be visible (VX window open, editor view, preview working).",
        );
      }
      return { at: sec(time), source, ...summarizeStats(stats) };
    },
  },
];
