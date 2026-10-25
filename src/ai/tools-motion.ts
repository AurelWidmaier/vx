import type { ParamValue } from "@vx/shared-types";
import { setGeneratorParams } from "../editor/commands/params";
import { insertMotionClip } from "../editor/commands/timeline";
import { compileMotion, isMotionClip, SCRIPT_PARAM, type MotionParamDecl } from "../editor/motion";
import { newId } from "../editor/new-project";
import {
  loadMotionTemplates,
  MOTION_TEMPLATES,
  saveMotionTemplate,
  useMotionTemplates,
  type MotionTemplate,
} from "../editor/motion-templates";
import { hasSoundCues, motionSoundCommands } from "../editor/motion-sounds";
import { useTransport } from "../editor/transport";
import { loadCore } from "../engine/core";
import { describeClip } from "./describe";
import {
  findClip,
  obj,
  optNum,
  optStr,
  RichResult,
  S,
  str,
  toFlicks,
  ToolError,
  type AiTool,
  type Args,
  type ToolContext,
} from "./tool";

/**
 * Motion Graphics als Skript (docs/PLAN-ki-schnitt.md, K4): Claude schreibt Rhai-Skripte, die jedes
 * Bild selbst zeichnen. Vor dem Einfügen wird das Skript übersetzt – Fehler gehen mit Zeile zurück.
 */

async function compile(script: string): Promise<MotionParamDecl[]> {
  const result = compileMotion(await loadCore(), script);
  if (!result.ok) {
    const { message, line, column } = result.error;
    throw new ToolError(
      `Script error${line ? ` at line ${line}, column ${column}` : ""}: ${message}`,
    );
  }
  return result.params;
}

const isNums = (v: unknown, n: number) =>
  Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number");

/** Werte für Skript-Einstellungen prüfen (Typ aus `params()`; Farben auch als "#rrggbb"). */
function checkValues(decls: MotionParamDecl[], raw: Args): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const [name, v] of Object.entries(raw)) {
    const d = decls.find((x) => x.name === name);
    if (!d) {
      throw new ToolError(
        `The script has no setting "${name}" (declared: ${decls.map((x) => x.name).join(", ") || "none"}).`,
      );
    }
    const fail = (what: string): never => {
      throw new ToolError(`Setting "${name}" expects ${what}.`);
    };
    switch (d.kind) {
      case "number":
        out[name] = typeof v === "number" ? v : fail("a number");
        break;
      case "bool":
        out[name] = typeof v === "boolean" ? v : fail("true/false");
        break;
      case "text":
        out[name] = typeof v === "string" ? v : fail("a string");
        break;
      case "choice":
        out[name] =
          typeof v === "string" && d.options.includes(v)
            ? v
            : fail(`one of ${d.options.join(", ")}`);
        break;
      case "vec2":
        out[name] = isNums(v, 2) ? (v as [number, number]) : fail("[x, y]");
        break;
      case "color":
        out[name] = isNums(v, 4)
          ? (v as [number, number, number, number])
          : typeof v === "string"
            ? (hexColor(v) ?? fail('[r, g, b, a] in 0..1 or "#rrggbb"'))
            : fail('[r, g, b, a] in 0..1 or "#rrggbb"');
        break;
    }
  }
  return out;
}

function hexColor(s: string): [number, number, number, number] | null {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s.trim());
  if (!m) return null;
  const n = (i: number) => parseInt((m[1] + (m[2] ?? "ff")).slice(i, i + 2), 16) / 255;
  return [n(0), n(2), n(4), n(6)];
}

function findTemplate(id: string): MotionTemplate | undefined {
  return [...MOTION_TEMPLATES, ...useMotionTemplates.getState().templates].find((t) => t.id === id);
}

export const MOTION_TOOLS: AiTool[] = [
  {
    name: "vx_motion_templates",
    description:
      'List ready-made motion graphics (built-in: lower third, counter, progress bar, subscribe button, kinetic title, highlight circle, and the film kit: big text with marker, giant number, connection, price sticker, struck-through pills, checklist, comparison, two options, chapter marker, label tab, LIVE badge, typed prompt, step list, big title, info chips, end credits; plus the user\'s own). Use one via vx_add_motion {template, values, sfx: true}, or read its script (withScript) as a starting point for your own. Settings whose name ends in _at or is "times" are seconds after the clip start – bind them to spoken words (clip start = first word, then the offsets of the later words).',
    inputSchema: S.obj({ withScript: S.bool("Include the scripts (long).") }),
    run: async (args) => {
      await loadMotionTemplates();
      const core = await loadCore();
      const withScript = args.withScript === true;
      const list = (source: "builtin" | "own", items: MotionTemplate[]) =>
        items.map((t) => {
          const result = compileMotion(core, t.script);
          return {
            id: t.id,
            source,
            label: t.label.en === t.label.de ? t.label.en : `${t.label.en} / ${t.label.de}`,
            duration: t.duration,
            ...(t.description ? { description: t.description } : {}),
            settings: result.ok
              ? result.params.map((d) => ({ name: d.name, type: d.kind, default: d.default }))
              : [],
            ...(hasSoundCues(t.script) ? { sounds: true } : {}),
            ...(withScript ? { script: t.script } : {}),
          };
        });
      return [
        ...list("builtin", MOTION_TEMPLATES),
        ...list("own", useMotionTemplates.getState().templates),
      ];
    },
  },
  {
    name: "vx_save_motion_template",
    description:
      "Save a motion graphic clip (script, current setting values, length) as the user's own template – it then appears in the app under Text → Motion graphic → Yours.",
    inputSchema: S.obj(
      { clipId: S.str("Motion graphic clip id."), name: S.str("Template name.") },
      ["clipId", "name"],
    ),
    needsEditor: true,
    run: async (args, ctx) => {
      const clipId = str(args, "clipId");
      const { clip } = findClip(ctx.seq(), clipId);
      if (!isMotionClip(clip)) throw new ToolError(`Clip "${clipId}" is not a motion graphic.`);
      const tpl = await saveMotionTemplate(str(args, "name"), clipId);
      if (!tpl) throw new ToolError("Could not save the template.");
      return { id: tpl.id, name: tpl.label.de };
    },
  },
  {
    name: "vx_motion_api",
    description:
      "Read this BEFORE writing a motion graphic: the full script language (Rhai) for VX motion graphics – shapes, paths, gradients, text, effects, masks, easing, springs, parameters – with an example.",
    inputSchema: S.obj({}),
    run: async () => new RichResult([{ type: "text", text: (await loadCore()).motionApiDoc() }]),
  },
  {
    name: "vx_add_motion",
    description:
      "Add a motion graphic: a Rhai script (see vx_motion_api) that draws every frame – lower thirds, kinetic titles, counters, progress bars, call-to-actions, shapes, anything. It becomes a clip on a top track; its params() appear as editable, keyframable settings for the user. The script is compiled first; errors come back with line numbers. Check the look with vx_render_frames.",
    inputSchema: S.obj(
      {
        script: S.str("Rhai script with fn frame(c) and optionally fn params()."),
        template: S.str("Instead of script: template id from vx_motion_templates."),
        start: S.time("Seconds (default playhead)."),
        duration: S.num("Seconds (default 4)."),
        values: S.any('Values for settings declared in params(), e.g. {title: "Hi"}.'),
        sfx: S.bool(
          "Also place the sound effects the script declares in fn sfx(c) (whoosh, pop, impact … in sync with the motion). Templates with sounds: true have them.",
        ),
        group: S.group,
      },
      [],
    ),
    needsEditor: true,
    timeArgs: { start: "timeline" },
    run: async (args, ctx) => {
      const templateId = optStr(args, "template");
      const template = templateId ? findTemplate(templateId) : undefined;
      if (templateId && !template) throw new ToolError(`Unknown template "${templateId}".`);
      const script = optStr(args, "script") ?? template?.script;
      if (!script) throw new ToolError('Give "script" or "template".');
      const decls = await compile(script);
      const values = {
        ...(template && !args.script ? template.values : {}),
        ...(args.values === undefined ? {} : checkValues(decls, obj(args, "values"))),
      };
      const seq = ctx.seq();
      const rate = seq.format.frameRate;
      const start = optNum(args, "start");
      const id = newId("c");
      ctx.dispatch(
        insertMotionClip(
          seq.id,
          start !== undefined ? toFlicks(start, rate) : useTransport.getState().playhead,
          toFlicks(Math.max(0.1, optNum(args, "duration") ?? template?.duration ?? 4), rate),
          id,
          script,
          values,
        ),
      );
      const summary = { ...clipSummary(ctx, id), settings: decls.map((d) => d.name) };
      if (args.sfx !== true) return summary;
      const clip = findClip(ctx.seq(), id).clip;
      const { commands, placed, missing } = await motionSoundCommands(ctx.seq, [clip], {
        quiet: true,
      });
      for (const c of commands) ctx.dispatch(c);
      return {
        ...summary,
        sounds: placed.map((p) => ({ sound: p.sound, at: Math.round(p.at * 1000) / 1000 })),
        ...(missing.length > 0 ? { unknownSounds: missing } : {}),
      };
    },
  },
  {
    name: "vx_update_motion",
    description:
      'Change a motion graphic: replace its script and/or set values of its settings. Settings keep their values when the new script still declares them. For animated settings use vx_set_keyframes with effect "generator".',
    inputSchema: S.obj(
      {
        clipId: S.str("Motion graphic clip id."),
        script: S.str("New script (optional)."),
        values: S.any("Setting values (optional)."),
        group: S.group,
      },
      ["clipId"],
    ),
    needsEditor: true,
    run: async (args, ctx) => {
      const clipId = str(args, "clipId");
      const { clip } = findClip(ctx.seq(), clipId);
      if (!isMotionClip(clip) || clip.type !== "generator") {
        throw new ToolError(`Clip "${clipId}" is not a motion graphic.`);
      }
      const current = clip.params[SCRIPT_PARAM]?.value;
      const script = optStr(args, "script") ?? (typeof current === "string" ? current : "");
      const decls = await compile(script);
      const values = args.values === undefined ? {} : checkValues(decls, obj(args, "values"));
      const changes: Record<string, ParamValue> = { ...values };
      if (args.script !== undefined) changes[SCRIPT_PARAM] = script;
      if (Object.keys(changes).length > 0) {
        ctx.dispatch(setGeneratorParams(ctx.seq().id, clipId, changes));
      }
      return { ...clipSummary(ctx, clipId), settings: decls.map((d) => d.name) };
    },
  },
];

/** Clip ohne den (langen) Skript-Text – Claude kennt ihn ja. */
function clipSummary(ctx: ToolContext, clipId: string): Record<string, unknown> {
  const info = describeClip(findClip(ctx.seq(), clipId).clip, ctx.project(), ctx.seq());
  const params = Object.fromEntries(
    Object.entries((info.params as Record<string, unknown> | undefined) ?? {}).filter(
      ([name]) => name !== SCRIPT_PARAM,
    ),
  );
  return { ...info, params };
}
