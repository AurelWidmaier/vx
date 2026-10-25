import type { Clip, Keyframe, ParamValue } from "@vx/shared-types";
import { canHoldImageEffect } from "../editor/commands/fx";
import { setClipParams, setParamKeyframes } from "../editor/commands/params";
import { clipSourceAt } from "../editor/timemap";
import { coreIfLoaded } from "../engine/core";
import { evaluateParam } from "../engine/params";
import {
  findClip,
  num,
  optNum,
  optStr,
  S,
  sec,
  strList,
  ToolError,
  type AiTool,
  type Args,
  type ToolContext,
} from "./tool";
import { info, keys, type Point } from "./tools-zoom";

/**
 * Kamera-Effekte für den Schnitt (docs/PLAN-motion-v2.md, MG6; Muster aus der Film-Spezifikation
 * 5.13): Punch-in = harte Vergrößerung beim Schnitt, Wackler = kurzer Stoß über Positions-Keyframes.
 * Beides über `core.transform` – also sichtbar, bearbeitbar und rückgängig zu machen wie jede
 * andere Änderung.
 */

const TRANSFORM = "core.transform";
/** Punch-in-Muster je Schnitt (wiederholt) und Ursprung (Anteile der Bildfläche). */
const PUNCH_PATTERN = [1.0, 1.13, 1.0, 1.08, 1.17, 1.0, 1.1];
const PUNCH_ORIGIN: [number, number] = [0.5, 0.38];
/** Wackler: Versatz in Pixeln einer 1080 px hohen Fläche nach so vielen Sekunden (linear). */
const SHAKE: [number, [number, number]][] = [
  [0.035, [-16, 8]],
  [0.07, [13, -9]],
  [0.11, [-8, 5]],
  [0.155, [5, -3]],
  [0.215, [0, 0]],
];

const transformOf = (clip: Clip) => clip.effects.find((e) => e.effectId === TRANSFORM);
const animated = (clip: Clip, name: string) =>
  (transformOf(clip)?.params[name]?.keyframes?.length ?? 0) > 0;

/** Videoclips der Hauptspur (unterste Videospur) in Zeitreihenfolge. */
function mainVideoClips(ctx: ToolContext): Clip[] {
  const main = ctx.seq().tracks.find((t) => t.kind === "video");
  return [...(main?.clips ?? [])]
    .filter((c) => canHoldImageEffect(c) && c.enabled)
    .sort((a, b) => a.start - b.start);
}

/** Oberster sichtbarer Video-/Bildclip zur Timeline-Zeit `t` (Sekunden). */
function clipAt(ctx: ToolContext, t: number): Clip {
  const at = Math.round(t * 705_600_000);
  const tracks = ctx.seq().tracks.filter((tr) => tr.kind === "video" && !tr.hidden);
  for (const track of [...tracks].reverse()) {
    const clip = track.clips.find(
      (c) => canHoldImageEffect(c) && c.enabled && c.start <= at && at < c.start + c.duration,
    );
    if (clip) return clip;
  }
  throw new ToolError(`No video clip at ${t} s.`);
}

export const CAMERA_TOOLS: AiTool[] = [
  {
    name: "vx_punch_in",
    description:
      "Jump-cut punch-ins: each clip gets a fixed zoom from a repeating pattern (default 1.0, 1.13, 1.0, 1.08, 1.17, 1.0, 1.10), scaled around an origin (default 50 %/38 % – the face in a talking-head shot). Sets scale and position of core.transform; clips with animated scale/position are skipped. Default: all video clips of the main track. Use only on camera shots, not on screen recordings (give clipIds then; scale 1.0 resets a clip).",
    inputSchema: S.obj({
      clipIds: S.strList("Clips in order (default: main track video clips)."),
      pattern: {
        type: "array",
        items: { type: "number" },
        description: "Zoom per clip, repeated (1 = none, max 3).",
      },
      origin: {
        type: "array",
        items: { type: "number" },
        description: "[x, y] as share of the frame that stays in place (default [0.5, 0.38]).",
      },
      group: S.group,
    }),
    needsEditor: true,
    run: (args, ctx) => {
      const seq = ctx.seq();
      const clips =
        args.clipIds === undefined
          ? mainVideoClips(ctx)
          : strList(args, "clipIds").map((id) => findClip(seq, id).clip);
      const pattern = numbers(args, "pattern") ?? PUNCH_PATTERN;
      if (pattern.length === 0 || pattern.some((s) => s < 1 || s > 3)) {
        throw new ToolError('"pattern" values must be between 1 and 3.');
      }
      const [ox, oy] = numbers(args, "origin", 2) ?? PUNCH_ORIGIN;
      const { width, height } = seq.format;
      const applied: { clipId: string; scale: number }[] = [];
      const skipped: string[] = [];
      clips.forEach((clip, i) => {
        if (!canHoldImageEffect(clip) || animated(clip, "scale") || animated(clip, "position")) {
          skipped.push(clip.id);
          return;
        }
        const s = pattern[i % pattern.length];
        // Vergrößern um den Ursprung statt um die Mitte: der Ursprung bleibt an seiner Stelle.
        const position: ParamValue = [
          Math.round((s - 1) * (0.5 - ox) * width * 10) / 10,
          Math.round((s - 1) * (0.5 - oy) * height * 10) / 10,
        ];
        ctx.dispatch(setClipParams(seq.id, clip.id, TRANSFORM, { scale: s, position }));
        applied.push({ clipId: clip.id, scale: s });
      });
      return { applied, ...(skipped.length ? { skipped } : {}) };
    },
  },
  {
    name: "vx_shake",
    description:
      "Camera shake on an impact (short jolt, ~0.2 s, then back): position keyframes on the top-most video clip at that time (or clipId). Works on top of existing position animation.",
    inputSchema: S.obj(
      {
        at: S.time("Timeline seconds where the jolt starts."),
        clipId: S.str("Clip to shake (default: top-most video clip at that time)."),
        strength: S.num("Multiplier (default 1 = ±16 px on a 1080 px high frame)."),
        group: S.group,
      },
      ["at"],
    ),
    needsEditor: true,
    timeArgs: { at: "timeline" },
    run: (args, ctx) => shake(args, ctx),
  },
];

function numbers(args: Args, key: string, length?: number): number[] | undefined {
  const v = args[key];
  if (v === undefined) return undefined;
  if (
    !Array.isArray(v) ||
    !v.every((x) => typeof x === "number" && Number.isFinite(x)) ||
    (length !== undefined && v.length !== length)
  ) {
    throw new ToolError(
      length === undefined
        ? `"${key}" must be a list of numbers.`
        : `"${key}" must be ${length} numbers.`,
    );
  }
  return v as number[];
}

function shake(args: Args, ctx: ToolContext): unknown {
  const seq = ctx.seq();
  const t = num(args, "at");
  const id = optStr(args, "clipId");
  const clip = id ? findClip(seq, id).clip : clipAt(ctx, t);
  const local = t - clip.start / 705_600_000;
  const end = local + SHAKE[SHAKE.length - 1][0];
  if (local < 0 || end > sec(clip.duration) + 0.001) {
    throw new ToolError(`The shake (0.22 s from ${t} s) does not fit into clip ${clip.id}.`);
  }
  const k = (optNum(args, "strength") ?? 1) * (seq.format.height / 1080);
  const param = transformOf(clip)?.params.position;
  const core = coreIfLoaded();
  // Ausgangslage zur jeweiligen Zeit (auch wenn die Position schon animiert ist).
  const base = (s: number): [number, number] => {
    const at = clipSourceAt(clip, Math.round(s * 705_600_000));
    const v = evaluateParam(core, param, [0, 0], at);
    return Array.isArray(v) && v.length === 2 ? (v as [number, number]) : [0, 0];
  };
  const points: Point[] = [[local, base(local), "linear"]];
  for (const [dt, [dx, dy]] of SHAKE) {
    const [bx, by] = base(local + dt);
    points.push([local + dt, [bx + dx * k, by + dy * k], "linear"]);
  }
  const fresh = keys(ctx, clip, points);
  // Vorhandene Keyframes außerhalb des Stoßes bleiben.
  const [from, to] = [fresh[0].t, fresh[fresh.length - 1].t];
  const kept: Keyframe<ParamValue>[] = (param?.keyframes ?? []).filter(
    (kf) => kf.t < from || kf.t > to,
  );
  const merged = [...kept, ...fresh].sort((a, b) => a.t - b.t);
  ctx.dispatch(setParamKeyframes(seq.id, clip.id, TRANSFORM, "position", merged));
  return info(ctx, clip.id);
}
