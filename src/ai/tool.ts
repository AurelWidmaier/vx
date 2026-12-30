import type { Clip, ProjectFile, Rational, Sequence, Track } from "@vx/shared-types";
import type { EditCommand } from "../editor/command";
import type { ToolContent } from "../ipc/ai";
import { secondsToFlicks, snapToFrame } from "../editor/time";

/**
 * Werkzeuge für Claude (docs/PLAN-ki-schnitt.md). Jedes Werkzeug hat Name, Beschreibung und
 * JSON-Schema für MCP und einen Handler, der das Projekt nur über `ctx.dispatch` ändert (Regel 2).
 */

/** JSON-Schema (Teilmenge, wie MCP sie an Claude weitergibt). */
export type JsonSchema = Record<string, unknown>;

export interface ToolContext {
  /** Ändert das Projekt; alle Befehle eines Aufrufs (bzw. einer `group`) = ein Undo-Schritt. */
  dispatch(command: EditCommand): void;
  project(): ProjectFile;
  /** Hauptsequenz (die Timeline). */
  seq(): Sequence;
}

export interface AiTool {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  /** Braucht ein offenes Projekt im Editor (fast alle Werkzeuge). */
  needsEditor?: boolean;
  /**
   * Zeit-Argumente, die statt Sekunden auch ein gesprochenes Wort annehmen (`word-time.ts`):
   * „timeline“ = Timeline-Sekunden, „clip“ = Sekunden ab dem Anfang von `clipId`.
   */
  timeArgs?: Record<string, "timeline" | "clip">;
  /** Ergebnis wird als JSON-Text an Claude gegeben. */
  run(args: Args, ctx: ToolContext): unknown;
}

/** Fehler, die Claude lesen soll (falsche Argumente, unbekannte IDs …). */
export class ToolError extends Error {}

/** Ergebnis mit eigenem MCP-Inhalt (Text und Bilder gemischt) statt eines JSON-Texts. */
export class RichResult {
  constructor(readonly content: ToolContent[]) {}
}

export type Args = Record<string, unknown>;

// ---- Argumente ---------------------------------------------------------------

export function str(args: Args, key: string): string {
  const v = args[key];
  if (typeof v !== "string" || v === "") throw new ToolError(`"${key}" (string) is required.`);
  return v;
}

export function optStr(args: Args, key: string): string | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new ToolError(`"${key}" must be a string.`);
  return v;
}

export function num(args: Args, key: string): number {
  const v = args[key];
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new ToolError(`"${key}" (number) is required.`);
  }
  return v;
}

export function optNum(args: Args, key: string): number | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new ToolError(`"${key}" must be a number.`);
  }
  return v;
}

export function optBool(args: Args, key: string): boolean | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "boolean") throw new ToolError(`"${key}" must be true or false.`);
  return v;
}

export function strList(args: Args, key: string): string[] {
  const v = args[key];
  if (typeof v === "string") return [v];
  if (!Array.isArray(v) || v.length === 0 || !v.every((x) => typeof x === "string")) {
    throw new ToolError(`"${key}" must be a non-empty list of strings.`);
  }
  return v as string[];
}

export function obj(args: Args, key: string): Args {
  const v = args[key];
  if (typeof v !== "object" || v === null || Array.isArray(v)) {
    throw new ToolError(`"${key}" (object) is required.`);
  }
  return v as Args;
}

// ---- Zeit --------------------------------------------------------------------

/** Sekunden (von Claude) → Flicks auf dem Bildraster der Sequenz. */
export function toFlicks(seconds: number, rate: Rational): number {
  return snapToFrame(secondsToFlicks(seconds), rate);
}

/** Flicks → Sekunden, auf Millisekunden gerundet (reicht zum Lesen; Raster ist ≥ 1/120 s). */
export function sec(flicks: number): number {
  return Math.round((flicks / 705_600_000) * 1000) / 1000;
}

/** fps als Zahl (29.97 statt 30000/1001). */
export function fps(rate: Rational): number {
  return Math.round((rate.num / rate.den) * 1000) / 1000;
}

// ---- Suchen ------------------------------------------------------------------

export function findClip(seq: Sequence, clipId: string): { clip: Clip; track: Track } {
  for (const track of seq.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { clip, track };
  }
  throw new ToolError(`Unknown clip "${clipId}". Call vx_get_project for current ids.`);
}

export function findTrack(seq: Sequence, trackId: string): Track {
  const track = seq.tracks.find((t) => t.id === trackId);
  if (!track) throw new ToolError(`Unknown track "${trackId}".`);
  return track;
}

// ---- Schema-Bausteine ----------------------------------------------------------

export const S = {
  obj: (properties: Record<string, JsonSchema>, required: string[] = []): JsonSchema => ({
    type: "object",
    properties,
    required,
    additionalProperties: false,
  }),
  str: (description: string, extra: JsonSchema = {}): JsonSchema => ({
    type: "string",
    description,
    ...extra,
  }),
  num: (description: string, extra: JsonSchema = {}): JsonSchema => ({
    type: "number",
    description,
    ...extra,
  }),
  /** Zeit in Sekunden – oder ein gesprochenes Wort (`timeArgs` des Werkzeugs, `word-time.ts`). */
  time: (description: string): JsonSchema => ({
    description: `${description} Or bind it to speech: {"word": "giraffe", "mediaId"?, "occurrence"?: 2, "after"?: 10, "edge"?: "start"|"end", "offset"?: -0.2} (timeline words of the cached transcript, see vx_transcribe).`,
    anyOf: [
      { type: "number" },
      {
        type: "object",
        properties: {
          word: { type: "string" },
          mediaId: { type: "string" },
          occurrence: { type: "number" },
          after: { type: "number" },
          edge: { type: "string", enum: ["start", "end"] },
          offset: { type: "number" },
        },
        required: ["word"],
      },
    ],
  }),
  bool: (description: string): JsonSchema => ({ type: "boolean", description }),
  strList: (description: string): JsonSchema => ({
    type: "array",
    items: { type: "string" },
    description,
  }),
  any: (description: string): JsonSchema => ({ description }),
  group: {
    type: "string",
    description:
      "Optional undo group: consecutive calls with the same group become ONE undo step for the user.",
  } as JsonSchema,
};

/** Index für eine neue Spur direkt über bzw. unter `trackId` (Video wächst nach oben). */
export function newTrackIndex(
  project: ProjectFile,
  trackId: string,
  place: "above" | "below",
): number {
  const seq = project.sequences[project.rootSequenceId];
  const track = findTrack(seq, trackId);
  const index = seq.tracks.indexOf(track);
  return index + ((place === "above") === (track.kind === "video") ? 1 : 0);
}
