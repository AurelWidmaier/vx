import type { Clip, EffectInstance, Keyframe, ParamValue } from "@vx/shared-types";
import { deleteClips } from "../editor/commands/clips";
import { canHoldImageEffect } from "../editor/commands/fx";
import {
  gsapEasing,
  setClipParams,
  setParamKeyframes,
  type EasingSpec,
} from "../editor/commands/params";
import { insertAdjustmentBelow, isAdjustmentClip, mainTrack } from "../editor/commands/timeline";
import { opacityEffect } from "../editor/default-effects";
import { newId } from "../editor/new-project";
import { newEffectInstance } from "../engine/effects";
import { describeClip } from "./describe";
import {
  findClip,
  optBool,
  optNum,
  optStr,
  S,
  sec,
  str,
  ToolError,
  type AiTool,
  type ToolContext,
} from "./tool";
import { keys, type Point } from "./tools-zoom";

/**
 * Bildschirm-Karte (docs/PLAN-motion-v2.md, MG9; Film-Spezifikation 5.10): eine Bildschirmaufnahme
 * auf einer Überlagerungsspur wird zur Karte mit runden Ecken, Rand und Schatten (`core.style`),
 * fliegt von rechts herein und nach links hinaus (Position, Deckkraft, Unschärfe als Keyframes) –
 * darunter ein Anpassungsclip, der die Hauptspur weichzeichnet und abdunkelt, eingeblendet statt
 * hart geschaltet. Alles normale Effekte und Clips: im Editor sichtbar und änderbar.
 */

/** Karte 1660 × 934 auf 1920 × 1080 (Spezifikation) – Anteil der eingepassten Größe. */
const CARD_SCALE = 1660 / 1920;
/** Versatz beim Ein-/Ausflug: 420 px auf 1920 px Breite. */
const FLY = 420 / 1920;
const IN = 0.5;
const OUT = 0.3;
const BG_IN = 0.4;
const BG_OUT = 0.35;

const ease = (name: string): EasingSpec => gsapEasing(name) ?? "easeInOut";

/** Hintergrund-Clips einer früheren Karte (gleiche Lage, unter der Kartenspur, mit Unschärfe). */
function previousBackgrounds(ctx: ToolContext, card: Clip, trackIndex: number): string[] {
  return ctx
    .seq()
    .tracks.slice(0, trackIndex)
    .flatMap((t) => t.clips)
    .filter(
      (c) =>
        isAdjustmentClip(c) &&
        c.start === card.start &&
        c.duration === card.duration &&
        c.effects.some((e) => e.effectId === "fx.blur"),
    )
    .map((c) => c.id);
}

export const SCREEN_TOOLS: AiTool[] = [
  {
    name: "vx_screen_card",
    description:
      'Turn a screen recording (video/image clip on an overlay track above the main track) into a "screen card": scaled to 1660/1920 of the frame, rounded corners (22 px), thin light border and a big soft shadow, flies in from the right (0.5 s expo.out, with blur) and out to the left (0.3 s power3.in). Below it a background clip blurs and darkens the main track (camera), fading in 0.4 s and out 0.35 s so the blur "grows". mode "full": the card fills the frame (no corners, grows in from 70 %), no background blur. Calling it again on the same clip replaces the earlier setup. Pair it with the "label-tab" motion template and vx_zoom_region for UI details.',
    inputSchema: S.obj(
      {
        clipId: S.str("Video or image clip on a track above the main track."),
        mode: S.str('"card" (default) or "full".', { enum: ["card", "full"] }),
        scale: S.num("Size as share of the frame (default 0.865 for card, 1 for full)."),
        radius: S.num("Corner radius in px of a 1080 px high frame (default 22; full: 0)."),
        background: S.bool("Blur and darken the main track below (default true for card)."),
        blur: S.num("Background blur in px (Gaussian sigma) of a 1080 px high frame (default 22)."),
        animate: S.bool("Fly in and out (default true)."),
        group: S.group,
      },
      ["clipId"],
    ),
    needsEditor: true,
    run: (args, ctx) => screenCard(args, ctx),
  },
];

function screenCard(args: Parameters<AiTool["run"]>[0], ctx: ToolContext) {
  const seq = ctx.seq();
  const clipId = str(args, "clipId");
  const { clip, track } = findClip(seq, clipId);
  if (!canHoldImageEffect(clip)) throw new ToolError("A screen card needs a video or image clip.");
  const trackIndex = seq.tracks.indexOf(track);
  const main = mainTrack(seq);
  if (!main || trackIndex <= seq.tracks.indexOf(main)) {
    throw new ToolError(
      "Put the screen recording on a track above the main track first (vx_add_clip with overlay: true).",
    );
  }
  const mode = optStr(args, "mode") ?? "card";
  if (mode !== "card" && mode !== "full") throw new ToolError('"mode" is "card" or "full".');
  const full = mode === "full";
  const scale = optNum(args, "scale") ?? (full ? 1 : CARD_SCALE);
  if (scale <= 0 || scale > 4) throw new ToolError('"scale" must be between 0 and 4.');
  const radius = optNum(args, "radius") ?? (full ? 0 : 22);
  const animate = optBool(args, "animate") ?? true;
  const background = optBool(args, "background") ?? !full;
  const blurPx = optNum(args, "blur") ?? 22;

  const d = sec(clip.duration);
  // Kurze Clips: Ein- und Ausflug teilen sich höchstens die halbe Länge.
  const k = Math.min(1, d / 2 / (IN + OUT));
  const tIn = IN * k;
  const tOut = OUT * k;
  const dx = Math.round(FLY * seq.format.width);
  const set = (effect: string, name: string, points: Point[], value?: ParamValue) =>
    ctx.dispatch(setParamKeyframes(seq.id, clip.id, effect, name, keys(ctx, clip, points), value));

  // Aussehen
  ctx.dispatch(
    setClipParams(seq.id, clip.id, "core.style", {
      radius,
      borderWidth: full ? 0 : 2,
      borderColor: [1, 1, 1, 0.12],
      shadowOpacity: full ? 0 : 0.55,
      shadowColor: [0, 0, 0, 1],
      shadowBlur: 50,
      shadowOffset: [0, 40],
    }),
  );

  // Bewegung: Position (von rechts herein, nach links hinaus), Deckkraft, Unschärfe; bei „full“ wächst
  // die Karte aus 70 % heran.
  if (animate) {
    set("core.transform", "position", [
      [0, [dx, 0], ease("expo.out")],
      [tIn, [0, 0], "linear"],
      [d - tOut, [0, 0], ease("power3.in")],
      [d, [-dx, 0], "linear"],
    ]);
    set(
      "core.transform",
      "scale",
      full
        ? [
            [0, scale * 0.7, ease("expo.out")],
            [tIn, scale, "linear"],
          ]
        : [],
      scale,
    );
    set("core.opacity", "opacity", [
      [0, 0, ease("expo.out")],
      [tIn, 1, "linear"],
      [d - tOut, 1, ease("power3.in")],
      [d, 0, "linear"],
    ]);
    // fx.blur: Radius 1 = σ ≈ 2 % der Bildhöhe (≈ 22 px bei 1080).
    set("fx.blur", "radius", [
      [0, 1, ease("expo.out")],
      [tIn, 0, "linear"],
      [d - tOut, 0, ease("power3.in")],
      [d, 0.65, "linear"],
    ]);
  } else {
    set("core.transform", "position", [], [0, 0]);
    set("core.transform", "scale", [], scale);
    set("core.opacity", "opacity", [], 1);
  }

  // Hintergrund: früheren ersetzen, neuen unter die Kartenspur.
  const old = previousBackgrounds(ctx, clip, trackIndex);
  if (old.length > 0) ctx.dispatch(deleteClips(seq.id, old, false, false, false));
  let backgroundId: string | undefined;
  if (background) {
    backgroundId = newId("c");
    const blur = newEffectInstance("fx.blur");
    blur.params.radius = { value: Math.min(1, blurPx / 22) };
    // Wie im Film: eq=brightness=-0.09:saturation=0.78.
    const adjust = newEffectInstance("core.grade");
    adjust.params.brightness = { value: -0.09 };
    adjust.params.saturation = { value: -0.22 };
    const opacity: EffectInstance = opacityEffect();
    const effects = [opacity, adjust, blur];
    ctx.dispatch(
      insertAdjustmentBelow(seq.id, track.id, clip.start, clip.duration, backgroundId, effects),
    );
    const bg = findClip(ctx.seq(), backgroundId).clip;
    const kb = Math.min(1, d / 2 / (BG_IN + BG_OUT));
    const fade: Keyframe<ParamValue>[] = keys(ctx, bg, [
      [0, 0, ease("power2.out")],
      [BG_IN * kb, 1, "linear"],
      [d - BG_OUT * kb, 1, ease("power2.inOut")],
      [d, 0, "linear"],
    ]);
    ctx.dispatch(setParamKeyframes(seq.id, backgroundId, "core.opacity", "opacity", fade));
  }

  return {
    card: describeClip(findClip(ctx.seq(), clip.id).clip, ctx.project(), ctx.seq()),
    ...(backgroundId ? { backgroundClipId: backgroundId } : {}),
    ...(old.length > 0 ? { replacedBackground: old } : {}),
  };
}
