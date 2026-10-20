import type { Clip, ParamValue } from "@vx/shared-types";
import { useTranslation } from "react-i18next";
import {
  EASING_PRESETS,
  easingOf,
  hasKeyframeAt,
  isAnimated,
  keyframeTimes,
  setKeyframeEasing,
  toggleKeyframes,
} from "../../editor/commands/params";
import { selectRootSequence, useEditor } from "../../editor/store";
import { useTransport } from "../../editor/transport";
import { findEffectByRef, paramSpec } from "../../engine/effects";
import { evaluateParam } from "../../engine/params";
import { useCore } from "../../engine/useCore";
import { KeyframeButton } from "../../ui/KeyframeButton";
import { openContextMenu } from "../../ui/menu-store";
import { clipToSequence } from "./clip-time";

/**
 * Raute ‹◇› für einen oder mehrere Parameter eines Effekts (Zeile bzw. ganzer Abschnitt):
 * Keyframe am Kopf setzen/entfernen, zum vorherigen/nächsten springen; Rechtsklick auf eine
 * aktive Raute wählt die Kurve ab diesem Keyframe.
 */
export function KeyframeControl({
  clip,
  effectId,
  names,
  at,
}: {
  clip: Clip;
  /** Effekt-Bezug (Manifest-ID oder `effectRef`). */
  effectId: string;
  names: string[];
  /** Clip-Inhaltszeit des Abspielkopfs, `null` = Kopf außerhalb des Clips. */
  at: number | null;
}) {
  const { t } = useTranslation();
  const core = useCore();
  const effect = findEffectByRef(clip.effects, effectId);
  const times = keyframeTimes(effect, names);
  const on = at !== null && hasKeyframeAt(effect, names, at);
  const animated = names.some((n) => isAnimated(effect, n));
  const prev = at === null ? undefined : times.filter((x) => x < at).at(-1);
  const next = at === null ? undefined : times.find((x) => x > at);
  const go = (x: number | undefined) => {
    if (x !== undefined) useTransport.getState().setPlayhead(clipToSequence(clip, x));
  };
  const sequenceId = () => selectRootSequence(useEditor.getState()).id;

  const toggle = () => {
    if (at === null) return;
    const current: Record<string, ParamValue> = Object.fromEntries(
      names.map((n) => [
        n,
        evaluateParam(core, effect?.params[n], paramSpec(effectId, n).default, at),
      ]),
    );
    useEditor.getState().dispatch(toggleKeyframes(sequenceId(), clip.id, effectId, current, at));
  };

  const easingMenu = (e: React.MouseEvent) => {
    if (!on || at === null) return;
    const first = names
      .map((n) => effect?.params[n]?.keyframes?.find((k) => k.t === at))
      .find((k) => k !== undefined);
    const currentPreset = first ? easingOf(first) : null;
    openContextMenu(
      e,
      EASING_PRESETS.map((preset) => ({
        label: t(`keyframes.easing.${preset}`),
        checked: preset === currentPreset,
        onSelect: () =>
          useEditor
            .getState()
            .dispatch(setKeyframeEasing(sequenceId(), clip.id, effectId, names, at, preset)),
      })),
    );
  };

  return (
    <span onContextMenu={easingMenu} title={on ? t("keyframes.easingHint") : undefined}>
      <KeyframeButton
        state={on ? "on" : animated ? "animated" : "none"}
        hasPrev={prev !== undefined}
        hasNext={next !== undefined}
        onToggle={toggle}
        onPrev={() => go(prev)}
        onNext={() => go(next)}
        disabled={at === null}
      />
    </span>
  );
}
