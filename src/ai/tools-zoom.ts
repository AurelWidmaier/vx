import type { Clip, Keyframe, MediaAsset, ParamValue, ProjectFile } from "@vx/shared-types";
import { addEffectInstance } from "../editor/commands/fx";
import {
  gsapEasing,
  makeKeyframe,
  setParamKeyframes,
  type EasingSpec,
} from "../editor/commands/params";
import { clipSourceAt } from "../editor/timemap";
import { newEffectInstance } from "../engine/effects";
import { describeClip } from "./describe";
import {
  findClip,
  optBool,
  optNum,
  S,
  sec,
  str,
  toFlicks,
  ToolError,
  type AiTool,
  type Args,
  type ToolContext,
} from "./tool";

/**
 * Zoom auf eine Bildregion und Unkenntlich machen (docs/PLAN-motion-v2.md, MG4) – für
 * Bildschirmaufnahmen. Beides sind Effekte auf dem Quellbild (`core.zoom`, `core.redact`), der
 * Kasten des Clips bleibt; „Unkenntlich“ liegt in der Kette vor dem Zoom und zoomt mit.
 */

const ZOOM = "core.zoom";
const REDACT = "core.redact";

type Region = [number, number, number, number];

/** Bildgröße in Anzeigerichtung (Handyvideos sind gedreht gespeichert). */
function displaySize(asset: MediaAsset): [number, number] {
  const v = asset.info.video;
  if (!v) throw new ToolError("This clip has no picture.");
  const turned = v.rotation === 90 || v.rotation === 270;
  return turned ? [v.height, v.width] : [v.width, v.height];
}

function mediaOf(project: ProjectFile, clip: Clip): MediaAsset {
  if (clip.type !== "media" || clip.stream !== "video") {
    throw new ToolError("Zoom and redact work on video or image clips.");
  }
  const asset = project.media[clip.mediaId] as MediaAsset | undefined;
  if (!asset) throw new ToolError(`Media of ${clip.id} is missing.`);
  return asset;
}

/** Region [x0, y0, x1, y1] in Quell-Bildpunkten → Anteile 0…1 (geordnet, im Bild). */
function regionShare(args: Args, size: [number, number]): Region {
  const r = args.region;
  if (!Array.isArray(r) || r.length !== 4 || !r.every((x) => typeof x === "number")) {
    throw new ToolError('"region" must be [x0, y0, x1, y1] in source pixels.');
  }
  const [x0, y0, x1, y1] = r as number[];
  const [w, h] = size;
  const cl = (v: number, max: number) => Math.min(Math.max(v / max, 0), 1);
  const out: Region = [
    cl(Math.min(x0, x1), w),
    cl(Math.min(y0, y1), h),
    cl(Math.max(x0, x1), w),
    cl(Math.max(y0, y1), h),
  ];
  if (out[2] - out[0] < 0.005 || out[3] - out[1] < 0.005) {
    throw new ToolError(`The region is empty or outside the picture (${w}×${h} px).`);
  }
  return out;
}

const ease = (name: string): EasingSpec => gsapEasing(name) ?? "easeInOut";

export const info = (ctx: ToolContext, clipId: string) =>
  describeClip(findClip(ctx.seq(), clipId).clip, ctx.project(), ctx.seq());

/** Keyframe: Sekunden ab Clipanfang, Wert, Kurve bis zum nächsten. */
export type Point = [number, ParamValue, EasingSpec];

/** Keyframes in Clip-Sekunden → Keyframes in Quellzeit (wie `vx_set_keyframes`). */
export function keys(ctx: ToolContext, clip: Clip, points: Point[]): Keyframe<ParamValue>[] {
  const rate = ctx.seq().format.frameRate;
  const end = sec(clip.duration);
  return points
    .filter(([t]) => t >= 0 && t <= end + 0.001)
    .map(([t, v, e]) => makeKeyframe(clipSourceAt(clip, toFlicks(t, rate)), v, e));
}

export const ZOOM_TOOLS: AiTool[] = [
  {
    name: "vx_zoom_region",
    description:
      "Zoom into a region of a video/image clip (screen recordings, details) and back out; the clip's box stays, only its content is magnified and never shows an empty edge. Optionally draws a highlight frame around the region. Region in SOURCE pixels [x0, y0, x1, y1] of the picture as displayed (vx_list_media width/height). Times in seconds from the clip start. Replaces earlier zoom keyframes of that clip.",
    inputSchema: S.obj(
      {
        clipId: S.str("Video or image clip."),
        region: {
          type: "array",
          items: { type: "number" },
          description: "[x0, y0, x1, y1] in source pixels.",
        },
        scale: S.num("Zoom factor (default: fit the region with 10 % air, max 10)."),
        at: S.time("Zoom starts, seconds from the clip start (default 0)."),
        hold: S.num("Seconds fully zoomed in (default 2.4)."),
        zoomIn: S.num("Zoom-in duration (default 0.65, power3.inOut)."),
        zoomOut: S.num("Zoom-out duration (default 0.55, power3.inOut; 0 = stay zoomed)."),
        frame: S.bool("Draw a highlight frame around the region (default true)."),
        frameColor: {
          type: "array",
          items: { type: "number" },
          description: "[r, g, b, a] 0…1 (default yellow).",
        },
        group: S.group,
      },
      ["clipId", "region"],
    ),
    needsEditor: true,
    timeArgs: { at: "clip" },
    run: (args, ctx) => {
      const seq = ctx.seq();
      const clipId = str(args, "clipId");
      const { clip } = findClip(seq, clipId);
      const size = displaySize(mediaOf(ctx.project(), clip));
      const [u0, v0, u1, v1] = regionShare(args, size);
      // Standard: Region füllt das Bild bis auf 10 % Luft (die engere Achse zählt).
      const fit = 0.9 / Math.max(u1 - u0, v1 - v0);
      const scale = Math.min(Math.max(optNum(args, "scale") ?? fit, 1), 10);
      const t0 = optNum(args, "at") ?? 0;
      const zin = Math.max(optNum(args, "zoomIn") ?? 0.65, 0.01);
      const hold = Math.max(optNum(args, "hold") ?? 2.4, 0);
      const zout = Math.max(optNum(args, "zoomOut") ?? 0.55, 0);
      const t1 = t0 + zin;
      const t2 = t1 + hold;
      const t3 = t2 + zout;
      const curve = ease("power3.inOut");
      const scaleKeys: Point[] = [
        [t0, 1, curve],
        [t1, scale, zout > 0 ? "hold" : curve],
      ];
      if (zout > 0) scaleKeys.push([t2, scale, curve], [t3, 1, curve]);
      const center: ParamValue = [(u0 + u1) / 2, (v0 + v1) / 2];
      ctx.dispatch(setParamKeyframes(seq.id, clipId, ZOOM, "scale", keys(ctx, clip, scaleKeys)));
      ctx.dispatch(setParamKeyframes(seq.id, clipId, ZOOM, "center", [], center));
      // Rahmen: zeichnet sich 0,5 s nach Zoom-Start in 0,5 s, blendet 0,6 s vor Ende aus.
      const withFrame = optBool(args, "frame") ?? true;
      const raw = args.frameColor ?? [1, 0.82, 0.1, 1];
      if (!Array.isArray(raw) || raw.length !== 4 || !raw.every((x) => typeof x === "number")) {
        throw new ToolError('"frameColor" must be [r, g, b, a] in 0…1.');
      }
      const color = raw as [number, number, number, number];
      const fade = (zout > 0 ? t3 : t2) - 0.6;
      const progress: Point[] = withFrame
        ? [
            [t0 + 0.5, 0, ease("power2.inOut")],
            [t0 + 1.0, 1, "hold"],
          ]
        : [];
      const alpha: Point[] = withFrame
        ? [
            [Math.max(fade - 0.3, t0 + 1.0), color, "linear"],
            [Math.max(fade, t0 + 1.05), [color[0], color[1], color[2], 0], "hold"],
          ]
        : [];
      ctx.dispatch(
        setParamKeyframes(seq.id, clipId, ZOOM, "frameProgress", keys(ctx, clip, progress), 0),
      );
      ctx.dispatch(
        setParamKeyframes(seq.id, clipId, ZOOM, "frameColor", keys(ctx, clip, alpha), color),
      );
      ctx.dispatch(setParamKeyframes(seq.id, clipId, ZOOM, "frameMin", [], [u0, v0]));
      ctx.dispatch(setParamKeyframes(seq.id, clipId, ZOOM, "frameMax", [], [u1, v1]));
      return {
        clip: info(ctx, clipId),
        zoom: { scale: Math.round(scale * 100) / 100, in: t0, full: t1, out: zout > 0 ? t2 : null },
      };
    },
  },
  {
    name: "vx_redact",
    description:
      "Hide a region of a video/image clip (tokens, e-mails, faces): blurred, tinted box with rounded corners on the source picture – it follows vx_zoom_region. Region in SOURCE pixels [x0, y0, x1, y1] of the picture as displayed. Optional from/to (seconds from the clip start) limit when it is visible. Returns the effect ref (change it with vx_set_params).",
    inputSchema: S.obj(
      {
        clipId: S.str("Video or image clip."),
        region: {
          type: "array",
          items: { type: "number" },
          description: "[x0, y0, x1, y1] in source pixels.",
        },
        from: S.time("Visible from, seconds from the clip start (default: whole clip)."),
        to: S.time("Visible until, seconds from the clip start."),
        blur: S.num("Blur radius as share of the picture height (default 0.0065)."),
        group: S.group,
      },
      ["clipId", "region"],
    ),
    needsEditor: true,
    timeArgs: { from: "clip", to: "clip" },
    run: (args, ctx) => {
      const seq = ctx.seq();
      const clipId = str(args, "clipId");
      const { clip } = findClip(seq, clipId);
      const [u0, v0, u1, v1] = regionShare(args, displaySize(mediaOf(ctx.project(), clip)));
      const effect = newEffectInstance(REDACT);
      const size: ParamValue = [u1 - u0, v1 - v0];
      effect.params.center = { value: [(u0 + u1) / 2, (v0 + v1) / 2] };
      effect.params.size = { value: size };
      const blur = optNum(args, "blur");
      if (blur !== undefined) effect.params.blur = { value: Math.min(Math.max(blur, 0), 0.05) };
      ctx.dispatch(addEffectInstance(seq.id, clipId, effect));
      const ref = `${REDACT}#${effect.id}`;
      const from = optNum(args, "from");
      const to = optNum(args, "to");
      if (from !== undefined || to !== undefined) {
        // Sichtbarkeit über die Größe: außerhalb des Fensters 0 (harte Sprünge, „hold“).
        const points: [number, ParamValue, EasingSpec | "hold"][] = [];
        if (from !== undefined && from > 0) points.push([0, [0, 0], "hold"]);
        points.push([from ?? 0, size, "hold"]);
        if (to !== undefined) points.push([to, [0, 0], "hold"]);
        ctx.dispatch(setParamKeyframes(seq.id, clipId, ref, "size", keys(ctx, clip, points)));
      }
      return { ref, clip: info(ctx, clipId) };
    },
  },
];
