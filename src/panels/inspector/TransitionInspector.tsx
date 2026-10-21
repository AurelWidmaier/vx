import type { ParamValue, Transition } from "@vx/shared-types";
import { Copy, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import {
  applyTransitionToTrack,
  maxTransitionDuration,
  updateTransition,
} from "../../editor/commands/transitions";
import { selectRootSequence, useEditor } from "../../editor/store";
import { FLICKS_PER_SECOND } from "../../editor/time";
import { removeSelectedTransition } from "../../editor/transition-actions";
import { effectManifest } from "../../engine/effects";
import { Button } from "../../ui/Button";
import { NumberField } from "../../ui/NumberField";
import { PropertyRow } from "../../ui/PropertyRow";
import { Section } from "../../ui/Section";
import { Slider } from "../../ui/Slider";
import { ParamRow } from "./ParamRow";

/** Kürzeste Dauer eines Übergangs in Sekunden. */
const MIN_SECONDS = 0.1;

/**
 * Inspector eines ausgewählten Übergangs: Dauer (höchstens so lang wie der kürzere Clip), die
 * Parameter aus dem Manifest, „Auf alle anwenden“ (alle Schnitte der Spur) und Entfernen.
 */
export function TransitionInspector({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const seq = useEditor(selectRootSequence);
  const dispatch = useEditor((s) => s.dispatch);
  const endGesture = useEditor((s) => s.endGesture);
  let found: { tr: Transition; max: number } | undefined;
  for (const track of seq.tracks) {
    const tr = track.transitions.find((x) => x.id === id);
    const a = tr && track.clips.find((c) => c.id === tr.fromClipId);
    const b = tr && track.clips.find((c) => c.id === tr.toClipId);
    if (tr && a && b) found = { tr, max: maxTransitionDuration(a, b) };
  }
  if (!found) {
    // Übergang gibt es nicht mehr (z. B. nach Undo): Auswahl aufheben.
    queueMicrotask(() => useUi.getState().setSelectedTransition(null));
    return null;
  }
  const { tr, max } = found;
  const m = effectManifest(tr.effect.effectId);
  const name = i18n.language.startsWith("de") ? m.label.de : m.label.en;
  const seconds = tr.duration / FLICKS_PER_SECOND;
  const maxSeconds = Math.max(MIN_SECONDS, max / FLICKS_PER_SECOND);
  const spec = { min: MIN_SECONDS, max: maxSeconds, step: 0.1 };
  const setSeconds = (v: number, gesture?: string) =>
    dispatch(updateTransition(seq.id, tr.id, { duration: v * FLICKS_PER_SECOND }, gesture));
  return (
    <div className="inspector">
      <header className="inspector__bar">
        <span className="inspector__tab is-active">{t("transitions.title")}</span>
      </header>
      <div className="inspector__body">
        <Section title={name}>
          <PropertyRow label={t("transitions.duration")}>
            <Slider
              value={seconds}
              spec={spec}
              ariaLabel={t("transitions.duration")}
              onChange={(v) => setSeconds(v, "duration")}
              onChangeEnd={endGesture}
            />
            <NumberField
              value={seconds}
              spec={spec}
              unit="s"
              ariaLabel={t("transitions.duration")}
              onChange={(v) => setSeconds(v, "duration")}
              onChangeEnd={endGesture}
            />
          </PropertyRow>
          {m.params.map((p) => (
            <ParamRow
              key={p.name}
              effectId={tr.effect.effectId}
              name={p.name}
              effect={tr.effect}
              at={null}
              onChange={(v: ParamValue, g) =>
                dispatch(updateTransition(seq.id, tr.id, { params: { [p.name]: v } }, g))
              }
              onEnd={endGesture}
            />
          ))}
          {m.source && (
            <p className="transition-source">
              {m.source.author ? `${m.source.author} · ` : ""}
              {m.source.license}
            </p>
          )}
        </Section>
      </div>
      <footer className="inspector__footer">
        <Button icon={Copy} onClick={() => dispatch(applyTransitionToTrack(seq.id, tr.id))}>
          {t("transitions.applyAll")}
        </Button>
        <Button icon={Trash2} onClick={() => void removeSelectedTransition()}>
          {t("transitions.remove")}
        </Button>
      </footer>
    </div>
  );
}
