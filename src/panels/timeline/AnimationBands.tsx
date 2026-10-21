import type { Clip } from "@vx/shared-types";
import { useTranslation } from "react-i18next";
import { animationLabel } from "../../editor/animations";
import { ANIMATION_EFFECT, clipAnimation } from "../../editor/commands/animation";
import { FLICKS_PER_SECOND } from "../../editor/time";

/** Dauer einer Animationsart in Sekunden (höchstens die Cliplänge), 0 = keine. */
function seconds(clip: Clip, kind: "in" | "out" | "combo"): number {
  if (!clipAnimation(clip, kind)) return 0;
  const v = clip.effects.find((e) => e.effectId === ANIMATION_EFFECT)?.params[`${kind}Duration`]
    ?.value;
  const d = typeof v === "number" ? v : 0;
  return Math.min(d, clip.duration / FLICKS_PER_SECOND);
}

/**
 * Animationen auf dem Clip (wie in gängigen Editoren): helle Fläche über die Dauer von Ein (am
 * Anfang) bzw. Aus (am Ende), bei Kombi über den ganzen Clip – mit dem Namen als Tooltip.
 */
export function AnimationBands({ clip, pxPerSecond }: { clip: Clip; pxPerSecond: number }) {
  const { i18n } = useTranslation();
  const bands = (["in", "out", "combo"] as const)
    .map((kind) => ({ kind, s: seconds(clip, kind) }))
    .filter((b) => b.s > 0);
  if (bands.length === 0) return null;
  return (
    <>
      {bands.map(({ kind, s }) => (
        <span
          key={kind}
          className={`clip__anim clip__anim--${kind}`}
          style={kind === "combo" ? undefined : { width: s * pxPerSecond }}
          title={animationLabel(clipAnimation(clip, kind), i18n.language)}
        />
      ))}
    </>
  );
}
