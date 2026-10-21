import type { AnimationKind, AnimationPreset, Clip } from "@vx/shared-types";
import { Ban } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { animationLabel, animationPresets, previewKeyframes } from "../../editor/animations";
import { ANIMATION_EFFECT, clipAnimation, setAnimation } from "../../editor/commands/animation";
import { setClipParams } from "../../editor/commands/params";
import { selectRootSequence, useEditor } from "../../editor/store";
import { Tabs } from "../../ui/Tabs";
import { useClipTime } from "./clip-time";
import { ParamRow } from "./ParamRow";

/** Kantenlänge des Vorschau-Kästchens in der Kachel (px). */
const PREVIEW_PX = 26;

/** Kachel einer Vorlage: das Kästchen spielt die Animation, solange die Maus darauf ist. */
function AnimationTile({
  preset,
  label,
  selected,
  onSelect,
}: {
  preset: AnimationPreset;
  label: string;
  selected: boolean;
  onSelect(): void;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const running = useRef<Animation | null>(null);
  const start = () => {
    running.current?.cancel();
    running.current =
      box.current?.animate(previewKeyframes(preset, PREVIEW_PX), {
        duration: Math.max(300, preset.duration * 1000),
        iterations: Infinity,
      }) ?? null;
  };
  const stop = () => {
    running.current?.cancel();
    running.current = null;
  };
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      className={["speed-tile", "anim-tile", selected ? "is-selected" : ""].join(" ").trim()}
      onClick={onSelect}
      onMouseEnter={start}
      onMouseLeave={stop}
      onFocus={start}
      onBlur={stop}
      title={label}
    >
      <span className="speed-tile__art">
        <span
          ref={box}
          className="anim-tile__box"
          style={{
            transformOrigin: `${preset.origin[0] * 100}% ${preset.origin[1] * 100}%`,
          }}
        />
      </span>
      <span className="speed-tile__label">{label}</span>
    </button>
  );
}

/**
 * Reiter „Animation“: Ein / Aus / Kombi mit Vorlagen (`presets/animations`, aus Animate.css) und
 * Dauer. Gerechnet wird in `vx_core::animation` (Vorschau = Export); Kombi und Ein/Aus schließen
 * sich aus. Die Auswahl gilt für alle gewählten Videoclips.
 */
export function AnimationTab({ clip }: { clip: Clip }) {
  const { t, i18n } = useTranslation();
  const [kind, setKind] = useState<AnimationKind>("in");
  const seq = useEditor(selectRootSequence);
  const dispatch = useEditor((s) => s.dispatch);
  const endGesture = useEditor((s) => s.endGesture);
  const selected = useUi((s) => s.selectedClips);
  const at = useClipTime(clip);
  const current = clipAnimation(clip, kind);
  const effect = clip.effects.find((e) => e.effectId === ANIMATION_EFFECT);
  const choose = (id: string) =>
    dispatch(setAnimation(seq.id, selected.includes(clip.id) ? selected : [clip.id], kind, id));
  const duration = `${kind}Duration`;
  return (
    <>
      <Tabs
        className="inspector__segment"
        ariaLabel={t("inspector.tabAnimation")}
        value={kind}
        onChange={setKind}
        items={[
          { value: "in", label: t("inspector.animIn") },
          { value: "out", label: t("inspector.animOut") },
          { value: "combo", label: t("inspector.animCombo") },
        ]}
      />
      <div className="anim-grid" role="radiogroup" aria-label={t("inspector.tabAnimation")}>
        <button
          type="button"
          role="radio"
          aria-checked={current === ""}
          className={["speed-tile", "anim-tile", current === "" ? "is-selected" : ""]
            .join(" ")
            .trim()}
          onClick={() => choose("")}
        >
          <span className="speed-tile__art">
            <Ban size={22} strokeWidth={1.5} />
          </span>
          <span className="speed-tile__label">{t("inspector.animNone")}</span>
        </button>
        {animationPresets(kind).map((p) => (
          <AnimationTile
            key={p.id}
            preset={p}
            label={animationLabel(p.id, i18n.language)}
            selected={current === p.id}
            onSelect={() => choose(p.id)}
          />
        ))}
      </div>
      {current !== "" && (
        <div className="anim-duration">
          <ParamRow
            effectId={ANIMATION_EFFECT}
            name={duration}
            effect={effect}
            at={at}
            onChange={(v, g) =>
              dispatch(setClipParams(seq.id, clip.id, ANIMATION_EFFECT, { [duration]: v }, g))
            }
            onEnd={endGesture}
          />
        </div>
      )}
    </>
  );
}
