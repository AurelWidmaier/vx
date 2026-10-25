import type { Clip, MediaAsset } from "@vx/shared-types";
import { transcribeMedia } from "../editor/auto-subtitle-actions";
import { wordsOnTimeline, type Word } from "../editor/auto-subtitles";
import { findClip, ToolError, type AiTool, type Args, type ToolContext } from "./tool";

/**
 * Zeiten über gesprochene Wörter (docs/PLAN-motion-v2.md, MG6): statt Sekunden darf ein Zeit-Argument
 * `{ word: "Giraffe", mediaId?, occurrence?, after?, edge?, offset? }` sein. Gesucht wird in den
 * Wörtern, wie sie auf der Timeline liegen (`wordsOnTimeline`: herausgeschnittene zählen nicht,
 * Tempo/Umkehren eingerechnet). Welche Argumente das dürfen, meldet das Werkzeug in `timeArgs`.
 */

export interface WordQuery {
  /** Wort oder Wortfolge („die Giraffe“); Groß-/Kleinschreibung und Satzzeichen zählen nicht. */
  word: string;
  /** Die n-te Fundstelle auf der Timeline (ab 1, Standard 1). */
  occurrence?: number;
  /** Erste Fundstelle ab dieser Timeline-Zeit (Sekunden). */
  after?: number;
  /** Anfang (Standard) oder Ende der Wortfolge. */
  edge?: "start" | "end";
  /** Sekunden, die dazugerechnet werden (z. B. −0,2 = kurz vor dem Wort). */
  offset?: number;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, "");

/** Fundstelle einer Wortfolge in Timeline-Wörtern (sortiert) → Zeit in Sekunden. */
export function findWordTime(words: Word[], q: WordQuery): number {
  const wanted = q.word.split(/\s+/).map(norm).filter(Boolean);
  if (wanted.length === 0) throw new ToolError('"word" is empty.');
  const hits: Word[][] = [];
  for (let i = 0; i + wanted.length <= words.length; i++) {
    const run = words.slice(i, i + wanted.length);
    if (run.every((w, k) => norm(w.text) === wanted[k])) hits.push(run);
  }
  const after = q.after;
  const candidates = after === undefined ? hits : hits.filter((h) => h[0].start >= after - 1e-3);
  const n = Math.max(1, Math.round(q.occurrence ?? 1));
  const hit = candidates[n - 1];
  if (!hit) {
    const found = hits.map((h) => h[0].start).join(", ");
    throw new ToolError(
      `"${q.word}"${n > 1 ? ` (occurrence ${n})` : ""}${after !== undefined ? ` after ${after} s` : ""} is not spoken on the timeline${hits.length ? ` – found at ${found} s` : ""}.`,
    );
  }
  const t = q.edge === "end" ? hit[hit.length - 1].end : hit[0].start;
  return Math.round((t + (q.offset ?? 0)) * 1000) / 1000;
}

/** Medium der Wortsuche: angegeben, sonst das einzige Medium mit Ton auf der Timeline. */
function speechMedia(ctx: ToolContext, mediaId: unknown): MediaAsset {
  const project = ctx.project();
  if (typeof mediaId === "string") {
    const asset = project.media[mediaId] as MediaAsset | undefined;
    if (!asset) throw new ToolError(`Unknown media "${mediaId}".`);
    return asset;
  }
  const ids = new Set(
    ctx
      .seq()
      .tracks.flatMap((t) => t.clips)
      .flatMap((c) =>
        c.type === "media" && project.media[c.mediaId]?.info.audio ? [c.mediaId] : [],
      ),
  );
  if (ids.size !== 1) {
    throw new ToolError(
      `Give "mediaId" for the word: ${ids.size === 0 ? "no clip with sound is on the timeline" : `${ids.size} media with sound are on the timeline`}.`,
    );
  }
  return project.media[[...ids][0]] as MediaAsset;
}

/** Wörter eines Mediums auf der Timeline (alle Clips dieses Mediums, Ton und Bild nur einmal). */
async function timelineWords(ctx: ToolContext, asset: MediaAsset): Promise<Word[]> {
  if (!asset.info.audio) throw new ToolError(`${asset.name} has no sound to find words in.`);
  const transcript = await transcribeMedia(asset);
  const clips: Clip[] = ctx
    .seq()
    .tracks.flatMap((t) => t.clips)
    .filter((c) => c.type === "media" && c.mediaId === asset.id && c.enabled);
  const seen = new Set<string>();
  return clips
    .flatMap((c) => wordsOnTimeline(c, transcript))
    .filter((w) => {
      // Video und eingebetteter/verknüpfter Ton liefern dieselben Wörter.
      const key = `${w.start}|${w.text}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.start - b.start);
}

const isWordQuery = (v: unknown): v is WordQuery & { mediaId?: string } =>
  typeof v === "object" && v !== null && !Array.isArray(v) && "word" in v;

/** Ersetzt Wort-Angaben in den Zeit-Argumenten des Werkzeugs durch Sekunden. */
export async function resolveWordTimes(tool: AiTool, args: Args, ctx: ToolContext): Promise<Args> {
  const keys = Object.entries(tool.timeArgs ?? {}).filter(([k]) => isWordQuery(args[k]));
  if (keys.length === 0) return args;
  const out: Args = { ...args };
  for (const [key, relative] of keys) {
    const q = args[key] as WordQuery & { mediaId?: unknown };
    if (typeof q.word !== "string") throw new ToolError(`"${key}.word" must be a string.`);
    const words = await timelineWords(ctx, speechMedia(ctx, q.mediaId));
    let t = findWordTime(words, q);
    if (relative === "clip") {
      if (typeof args.clipId !== "string") throw new ToolError(`"${key}" needs "clipId".`);
      t -= findClip(ctx.seq(), args.clipId).clip.start / 705_600_000;
    }
    out[key] = Math.round(t * 1000) / 1000;
  }
  return out;
}
