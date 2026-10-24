import type { MediaAsset } from "@vx/shared-types";
import { sequenceDuration } from "../editor/commands/timeline";
import { useTransport } from "../editor/transport";
import { aiIpc, type ToolContent } from "../ipc/ai";
import {
  optNum,
  RichResult,
  S,
  sec,
  str,
  ToolError,
  type AiTool,
  type Args,
  type ToolContext,
} from "./tool";

/**
 * Werkzeuge, mit denen Claude das Material sieht (docs/PLAN-ki-schnitt.md, K2): Quellbilder,
 * gerenderte Sequenzbilder, Szenen und Pausen. Bilder rechnet Rust in den Cache, hier gehen nur Pfade.
 */

/** Höchstzahl Bilder je Aufruf (gleich wie in `ai_media.rs`). */
const MAX_FRAMES = 16;
/** Abstand zum Dateiende: genau am Ende gibt es kein Bild mehr. */
const END_MARGIN = 0.05;

/** `count` Zeitpunkte gleichmäßig in [from, to], jeweils in der Mitte ihres Abschnitts. */
export function sampleTimes(from: number, to: number, count: number): number[] {
  const n = Math.max(1, Math.min(MAX_FRAMES, Math.round(count)));
  const span = Math.max(0, to - from);
  return Array.from({ length: n }, (_, i) => round3(from + ((i + 0.5) * span) / n));
}

/** Sprech-/Tonbereiche = Lücken zwischen den Pausen (kürzer als 0,2 s fällt weg). */
export function soundSegments(
  duration: number,
  silences: readonly [number, number][],
): [number, number][] {
  const out: [number, number][] = [];
  let cursor = 0;
  for (const [start, end] of [...silences].sort((a, b) => a[0] - b[0])) {
    if (start - cursor >= 0.2) out.push([round3(cursor), round3(start)]);
    cursor = Math.max(cursor, end);
  }
  if (duration - cursor >= 0.2) out.push([round3(cursor), round3(duration)]);
  return out;
}

const round3 = (t: number) => Math.round(t * 1000) / 1000;

function media(ctx: ToolContext, args: Args): MediaAsset {
  const id = str(args, "mediaId");
  const asset = ctx.project().media[id] as MediaAsset | undefined;
  if (!asset) throw new ToolError(`Unknown media "${id}". Use vx_list_media.`);
  return asset;
}

function times(args: Args): number[] | undefined {
  const v = args.times;
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || !v.every((t) => typeof t === "number" && Number.isFinite(t))) {
    throw new ToolError('"times" must be a list of seconds.');
  }
  if (v.length > MAX_FRAMES) throw new ToolError(`At most ${MAX_FRAMES} times per call.`);
  return v as number[];
}

/** Text „t=…“ vor jedes Bild, damit Claude Bild und Zeit zuordnen kann. */
function framesContent(header: unknown, ts: number[], paths: string[]): ToolContent[] {
  const content: ToolContent[] = [{ type: "text", text: JSON.stringify(header) }];
  paths.forEach((path, i) => {
    content.push({ type: "text", text: `t=${ts[i]}s` });
    content.push({ type: "image", path });
  });
  return content;
}

export const MEDIA_TOOLS: AiTool[] = [
  {
    name: "vx_media_frames",
    description:
      "Look at a media file in the project: returns still images from the SOURCE file (rotation and HDR handled) with their source times. Give exact `times`, or `count` frames spread evenly over from..to (default: whole file, 8 frames). Use it to understand what each clip shows before cutting. Max 16 per call.",
    inputSchema: S.obj(
      {
        mediaId: S.str("Media id from vx_list_media."),
        times: { type: "array", items: { type: "number" }, description: "Source times, seconds." },
        count: S.num("Number of evenly spread frames (default 8)."),
        from: S.num("Range start, seconds (default 0)."),
        to: S.num("Range end, seconds (default: file end)."),
        width: S.num("Image width in px (default 480, max 1280)."),
      },
      ["mediaId"],
    ),
    needsEditor: true,
    run: async (args, ctx) => {
      const asset = media(ctx, args);
      if (asset.kind === "audio") throw new ToolError("This media has no picture (audio only).");
      const duration = asset.info.duration / 705_600_000;
      const last = Math.max(0, duration - END_MARGIN);
      const ts =
        asset.kind === "image"
          ? []
          : (times(args) ??
            sampleTimes(
              optNum(args, "from") ?? 0,
              Math.min(optNum(args, "to") ?? duration, duration),
              optNum(args, "count") ?? 8,
            ));
      const clamped = ts.map((t) => round3(Math.min(Math.max(0, t), last)));
      const paths = await aiIpc.mediaFrames(
        asset.path,
        asset.fingerprint.partialHash,
        asset.info.video?.color.transfer ?? "bt709",
        clamped,
        optNum(args, "width") ?? 480,
      );
      return new RichResult(
        framesContent(
          { mediaId: asset.id, name: asset.name, duration: sec(asset.info.duration) },
          asset.kind === "image" ? [0] : clamped,
          paths,
        ),
      );
    },
  },
  {
    name: "vx_render_frames",
    description:
      "See the RESULT: renders timeline frames exactly like the export (all layers, text, effects, transitions). Default: the playhead. Use it to check your edit, titles and motion graphics. Max 16 per call.",
    inputSchema: S.obj({
      times: { type: "array", items: { type: "number" }, description: "Timeline times, seconds." },
      width: S.num("Image width in px (default 360, max 1280)."),
    }),
    needsEditor: true,
    run: async (args, ctx) => {
      const duration = sequenceDuration(ctx.seq()) / 705_600_000;
      if (duration <= 0) throw new ToolError("The timeline is empty.");
      const ts = (times(args) ?? [useTransport.getState().playhead / 705_600_000]).map((t) =>
        round3(Math.min(Math.max(0, t), Math.max(0, duration - END_MARGIN))),
      );
      const paths = await aiIpc.sequenceFrames(
        JSON.stringify(ctx.project()),
        ts,
        optNum(args, "width") ?? 360,
      );
      return new RichResult(framesContent({ duration: round3(duration) }, ts, paths));
    },
  },
  {
    name: "vx_analyze_media",
    description:
      "Analyse a media file's content: scene changes (hard cuts/big picture changes) and silences/pauses vs. sound segments, all in source seconds. First run per file can take a while for long 4K files (cached afterwards). Use it to find usable takes, cut points and speech pauses.",
    inputSchema: S.obj({ mediaId: S.str("Media id from vx_list_media.") }, ["mediaId"]),
    needsEditor: true,
    run: async (args, ctx) => {
      const asset = media(ctx, args);
      if (asset.kind === "image") throw new ToolError("Images have no timeline to analyse.");
      const duration = asset.info.duration / 705_600_000;
      const result = await aiIpc.analyzeMedia(
        asset.path,
        asset.fingerprint.partialHash,
        asset.info.video !== undefined,
        asset.info.audio !== undefined,
        duration,
      );
      return {
        mediaId: asset.id,
        name: asset.name,
        duration: round3(duration),
        scenes: result.scenes,
        ...(asset.info.audio
          ? { silences: result.silences, sound: soundSegments(duration, result.silences) }
          : { audio: false }),
      };
    },
  },
];
