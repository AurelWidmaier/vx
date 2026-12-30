import { useUi } from "../app/ui-store";
import {
  clampRoll,
  clampSlide,
  clampSlip,
  neighborOf,
  rollEdit,
  slideClip,
  slipClip,
  toggleClipsEnabled,
} from "../editor/commands/clips";
import { mainTrack } from "../editor/commands/timeline";
import {
  addEmptyTrack,
  canDeleteTrack,
  deleteTrack,
  renameTrack,
  setTrackFlag,
} from "../editor/commands/tracks";
import { secondsToFlicks } from "../editor/time";
import {
  S,
  ToolError,
  findClip,
  findTrack,
  num,
  optBool,
  optStr,
  sec,
  str,
  strList,
  toFlicks,
  type AiTool,
  type ToolContext,
} from "./tool";
import { clipInfo } from "./tools";

/**
 * Feinschnitt (Rollen, Slip, Slide), Spuren und Timeline-Schalter für Claude – dieselben Befehle wie
 * Trimmen-Werkzeug, Spurköpfe und Werkzeugleiste.
 */

const clipIdS = S.str("Clip id.");
const linked = () => useUi.getState().linked;

/** Begrenzter Wert ≠ Wunsch: Claude soll wissen, dass das Material nicht gereicht hat. */
function result(ctx: ToolContext, ids: string[], wanted: number, applied: number) {
  return {
    applied: sec(applied),
    ...(Math.abs(wanted - applied) > secondsToFlicks(0.05)
      ? { note: `Limited: ${sec(wanted)} s requested, not enough source media or clip length.` }
      : {}),
    clips: ids.map((id) => clipInfo(ctx, id)),
  };
}

const requireChange = (applied: number, why: string) => {
  if (applied === 0) throw new ToolError(why);
};

function lockedCheck(ctx: ToolContext, clipId: string): void {
  if (findClip(ctx.seq(), clipId).track.locked) {
    throw new ToolError("The clip's track is locked (vx_track with locked: false unlocks it).");
  }
}

export const EDIT_TOOLS: AiTool[] = [
  {
    name: "vx_roll",
    description:
      "Roll edit: move the cut between a clip and the clip directly after it. One gets longer, the other shorter; everything else stays in place (total length unchanged).",
    inputSchema: S.obj(
      {
        clipId: S.str("Clip on the LEFT of the cut."),
        by: S.num("Seconds; positive = cut later, negative = earlier."),
        group: S.group,
      },
      ["clipId", "by"],
    ),
    needsEditor: true,
    run: (args, ctx) => {
      const clipId = str(args, "clipId");
      lockedCheck(ctx, clipId);
      const seq = ctx.seq();
      const next = neighborOf(seq, clipId, "end");
      if (!next) throw new ToolError("No clip directly after this one on its track.");
      const wanted = toFlicks(num(args, "by"), seq.format.frameRate);
      const d = clampRoll(ctx.project(), seq, clipId, wanted, linked());
      requireChange(d, "The cut cannot move that way (no source media left).");
      ctx.dispatch(rollEdit({ sequenceId: seq.id, leftId: clipId, delta: d, linked: linked() }));
      return result(ctx, [clipId, next.id], wanted, d);
    },
  },
  {
    name: "vx_slip",
    description:
      "Slip edit: show a different part of the source inside the clip. Position and length on the timeline stay the same.",
    inputSchema: S.obj(
      {
        clipId: clipIdS,
        by: S.num("Source seconds; positive = later material, negative = earlier."),
        group: S.group,
      },
      ["clipId", "by"],
    ),
    needsEditor: true,
    run: (args, ctx) => {
      const clipId = str(args, "clipId");
      lockedCheck(ctx, clipId);
      const seq = ctx.seq();
      const wanted = secondsToFlicks(num(args, "by"));
      const d = clampSlip(ctx.project(), seq, clipId, wanted, linked());
      requireChange(d, "Nothing to slip: no source media left in that direction.");
      ctx.dispatch(slipClip({ sequenceId: seq.id, clipId, delta: d, linked: linked() }));
      return result(ctx, [clipId], wanted, d);
    },
  },
  {
    name: "vx_slide",
    description:
      "Slide edit: move a clip between its two direct neighbours; the previous clip gets longer/shorter and the next one compensates (total length unchanged). Needs a clip directly on both sides.",
    inputSchema: S.obj(
      {
        clipId: clipIdS,
        by: S.num("Seconds; positive = later, negative = earlier."),
        group: S.group,
      },
      ["clipId", "by"],
    ),
    needsEditor: true,
    run: (args, ctx) => {
      const clipId = str(args, "clipId");
      lockedCheck(ctx, clipId);
      const seq = ctx.seq();
      const prev = neighborOf(seq, clipId, "start");
      const next = neighborOf(seq, clipId, "end");
      if (!prev || !next) throw new ToolError("Slide needs a clip directly before and after.");
      const wanted = toFlicks(num(args, "by"), seq.format.frameRate);
      const d = clampSlide(ctx.project(), seq, clipId, wanted, linked());
      requireChange(d, "The neighbours have no source media or length left for that.");
      ctx.dispatch(slideClip({ sequenceId: seq.id, clipId, delta: d, linked: linked() }));
      return result(ctx, [prev.id, clipId, next.id], wanted, d);
    },
  },
  {
    name: "vx_enable_clips",
    description:
      "Switch clips on or off without deleting them (disabled clips are not shown, heard or exported).",
    inputSchema: S.obj(
      { clipIds: S.strList("Clips."), enabled: S.bool("true = on."), group: S.group },
      ["clipIds", "enabled"],
    ),
    needsEditor: true,
    run: (args, ctx) => {
      const enabled = optBool(args, "enabled") ?? true;
      const ids = strList(args, "clipIds");
      const change = ids.filter((id) => findClip(ctx.seq(), id).clip.enabled !== enabled);
      if (change.length > 0) ctx.dispatch(toggleClipsEnabled(ctx.seq().id, change));
      return ids.map((id) => clipInfo(ctx, id));
    },
  },
  {
    name: "vx_track",
    description:
      "Add, change or delete a track. Without trackId a new empty track of `kind` is added (video on top, audio at the bottom). With trackId: rename it, lock/hide/mute it, or delete it with its clips (not the main track).",
    inputSchema: S.obj({
      trackId: S.str("Track id from vx_get_project (omit to add a track)."),
      kind: S.str("For a new track.", { enum: ["video", "audio"] }),
      name: S.str("Track name."),
      locked: S.bool("Protect from editing."),
      hidden: S.bool("Hide the picture (video tracks)."),
      muted: S.bool("Mute the sound."),
      delete: S.bool("Delete the track and everything on it."),
      group: S.group,
    }),
    needsEditor: true,
    run: (args, ctx) => {
      const seqId = ctx.seq().id;
      let trackId = optStr(args, "trackId");
      if (trackId === undefined) {
        const kind = str(args, "kind");
        if (kind !== "video" && kind !== "audio") {
          throw new ToolError('"kind" must be "video" or "audio".');
        }
        const before = new Set(ctx.seq().tracks.map((t) => t.id));
        ctx.dispatch(addEmptyTrack(seqId, kind));
        trackId = ctx.seq().tracks.find((t) => !before.has(t.id))?.id ?? "";
      }
      const track = findTrack(ctx.seq(), trackId);
      if (optBool(args, "delete")) {
        if (!canDeleteTrack(track, mainTrack(ctx.seq()))) {
          throw new ToolError("The main track and locked tracks cannot be deleted.");
        }
        ctx.dispatch(deleteTrack(seqId, trackId));
        return { deleted: trackId };
      }
      const name = optStr(args, "name");
      if (name !== undefined) ctx.dispatch(renameTrack(seqId, trackId, name));
      for (const flag of ["locked", "hidden", "muted"] as const) {
        const value = optBool(args, flag);
        if (value !== undefined) ctx.dispatch(setTrackFlag(seqId, trackId, flag, value));
      }
      const t = findTrack(ctx.seq(), trackId);
      return {
        id: t.id,
        kind: t.kind,
        name: t.name,
        locked: t.locked,
        hidden: t.hidden,
        muted: t.muted,
      };
    },
  },
  {
    name: "vx_timeline_settings",
    description:
      "Read or change how the timeline behaves (the user's toolbar switches). magnetic: main track closes gaps and ripples. linked: extracted audio moves with its video. snapping: only affects mouse dragging. Restore what you changed when you are done.",
    inputSchema: S.obj({
      magnetic: S.bool("Magnetic main track."),
      linked: S.bool("Linked selection."),
      snapping: S.bool("Snapping while dragging."),
    }),
    needsEditor: true,
    run: (args) => {
      const magnetic = optBool(args, "magnetic");
      const link = optBool(args, "linked");
      const snapping = optBool(args, "snapping");
      useUi.setState({
        ...(magnetic !== undefined ? { magnetic } : {}),
        ...(link !== undefined ? { linked: link } : {}),
        ...(snapping !== undefined ? { snapping } : {}),
      });
      const s = useUi.getState();
      return { magnetic: s.magnetic, linked: s.linked, snapping: s.snapping };
    },
  },
];
