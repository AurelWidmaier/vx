import { insertMediaClip } from "../editor/commands/timeline";
import { setClipParams } from "../editor/commands/params";
import { fetchSfxCatalog, sfxMedia, VX_SFX_PREFIX, type SfxEntry } from "../editor/sfx-actions";
import { describeClip } from "./describe";
import {
  num,
  optNum,
  optStr,
  S,
  str,
  toFlicks,
  ToolError,
  type AiTool,
  type ToolContext,
} from "./tool";

/**
 * Soundeffekte für Claude (docs/PLAN-motion-v2.md, MG7): eigene „VX“-Sounds (synthetisch,
 * `vx_core::sfx`, immer da) und die Kenney-Bibliothek. Platzierung wie im Film-Mix: Whoosh/Riser so,
 * dass ihr lautester Punkt auf dem Ereignis liegt.
 */

const SEC = 705_600_000;

async function catalog(): Promise<SfxEntry[]> {
  try {
    return (await fetchSfxCatalog()).sounds;
  } catch (err) {
    throw new ToolError(`Sound list not available: ${String(err)}`);
  }
}

const brief = (s: SfxEntry) => ({
  id: s.id,
  name: s.label,
  category: s.category,
  duration: s.duration,
  ...(s.peak ? { peak: s.peak } : {}),
});

function allClipIds(ctx: ToolContext): Set<string> {
  return new Set(ctx.seq().tracks.flatMap((t) => t.clips.map((c) => c.id)));
}

export const SFX_TOOLS: AiTool[] = [
  {
    name: "vx_sfx_list",
    description:
      "Sound effects you can place with vx_add_sfx. Own VX sounds (always available, made for motion graphics): vx.whoosh, vx.whoosh_s, vx.pop, vx.click, vx.ding, vx.impact, vx.riser. Plus ~600 Kenney sounds (CC0) – search them by name or category.",
    inputSchema: S.obj({
      query: S.str('Words in the name, e.g. "glass" (optional).'),
      category: S.str('Category id, e.g. "vx" (optional).'),
    }),
    run: async (args) => {
      const q = optStr(args, "query")?.toLowerCase();
      const category = optStr(args, "category");
      const sounds = (await catalog()).filter(
        (s) =>
          (!category || s.category === category) &&
          (!q || `${s.label} ${s.labelDe ?? ""}`.toLowerCase().includes(q)),
      );
      return {
        total: sounds.length,
        sounds: sounds.slice(0, 60).map(brief),
        ...(sounds.length > 60 ? { note: "First 60 – narrow the query." } : {}),
      };
    },
  },
  {
    name: "vx_add_sfx",
    description:
      'Place a sound effect on a free audio track. `sound`: a VX sound name ("whoosh", "whoosh_s", "pop", "click", "ding", "impact", "riser") or any id from vx_sfx_list. `at` is the moment of the event (a move, a pop-in, an impact): whoosh/riser are shifted so their loudest point (55 %) lands on it, others start there. Typical: whoosh with fly-ins, pop with pop-ins, click per typed letters, impact with big titles (+ vx_shake), ding for checkmarks.',
    inputSchema: S.obj(
      {
        sound: S.str("Sound name or id."),
        at: S.time("Timeline seconds of the event."),
        gainDb: S.num("Volume in dB (default 0; the VX sounds are already mixed quietly)."),
        group: S.group,
      },
      ["sound", "at"],
    ),
    needsEditor: true,
    timeArgs: { at: "timeline" },
    run: async (args, ctx) => {
      const name = str(args, "sound");
      const id = name.includes(".") || name.includes("-") ? name : `${VX_SFX_PREFIX}${name}`;
      const entry = (await catalog()).find((s) => s.id === id);
      if (!entry) throw new ToolError(`Unknown sound "${name}" – see vx_sfx_list.`);
      const asset = await sfxMedia(entry.id, { quiet: true });
      const seq = ctx.seq();
      const rate = seq.format.frameRate;
      const length = asset.info.duration;
      // Lautester Punkt auf das Ereignis; vor dem Timeline-Anfang wird vorne gekürzt.
      const start = num(args, "at") * SEC - (entry.peak ?? 0) * length;
      const cut = Math.max(0, -start);
      const before = allClipIds(ctx);
      ctx.dispatch(
        insertMediaClip({
          sequenceId: seq.id,
          mediaId: asset.id,
          trackId: null,
          at: Math.max(0, toFlicks(start / SEC, rate)),
          magnetic: false,
          ...(cut > 0 ? { sourceIn: Math.round(cut), duration: length - Math.round(cut) } : {}),
        }),
      );
      const added = ctx
        .seq()
        .tracks.flatMap((t) => t.clips)
        .filter((c) => !before.has(c.id));
      if (added.length === 0) throw new ToolError("The sound could not be placed.");
      const gainDb = optNum(args, "gainDb");
      if (gainDb !== undefined) {
        for (const c of added) {
          ctx.dispatch(
            setClipParams(seq.id, c.id, "core.volume", {
              gainDb: Math.min(Math.max(gainDb, -60), 24),
            }),
          );
        }
      }
      return {
        sound: brief(entry),
        added: added.map((c) => describeClip(c, ctx.project(), ctx.seq())),
      };
    },
  },
];
