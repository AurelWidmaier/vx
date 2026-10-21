import type { Clip, ParamValue } from "@vx/shared-types";
import { useTranslation } from "react-i18next";
import { setClipParams } from "../../editor/commands/params";
import { fxEffectOf } from "../../editor/commands/timeline";
import { selectRootSequence, useEditor } from "../../editor/store";
import { effectManifest } from "../../engine/effects";
import { Section } from "../../ui/Section";
import { Tabs } from "../../ui/Tabs";
import { useClipTime } from "./clip-time";
import { KeyframeControl } from "./KeyframeControl";
import { ParamRow } from "./ParamRow";

/**
 * Inspector eines Effekt-Clips: die Werte seines Bildeffekts (aus dem Manifest, keyframefähig)
 * und die Mischung (Deckkraft, mit der der Effekt über das Bild darunter gelegt wird).
 */
export function FxInspector({ clip }: { clip: Clip }) {
  const { t, i18n } = useTranslation();
  const seq = useEditor(selectRootSequence);
  const dispatch = useEditor((s) => s.dispatch);
  const endGesture = useEditor((s) => s.endGesture);
  const at = useClipTime(clip);
  const effect = fxEffectOf(clip);
  const opacity = clip.effects.find((e) => e.effectId === "core.opacity");
  const de = i18n.language.startsWith("de");
  const set = (effectId: string, values: Record<string, ParamValue>, gesture?: string) =>
    dispatch(setClipParams(seq.id, clip.id, effectId, values, gesture, at ?? undefined));
  const manifest = effect ? effectManifest(effect.effectId) : undefined;
  return (
    <div className="inspector">
      <header className="inspector__bar">
        <Tabs
          variant="text"
          ariaLabel={t("panels.inspector")}
          value="fx"
          onChange={() => {}}
          items={[{ value: "fx", label: t("fx.effect") }]}
        />
      </header>
      <div className="inspector__body">
        {effect && manifest && (
          <Section title={de ? manifest.label.de : manifest.label.en}>
            {manifest.params.map((p) => (
              <ParamRow
                key={p.name}
                effectId={effect.effectId}
                name={p.name}
                effect={effect}
                at={at}
                onChange={(v, g) => set(effect.effectId, { [p.name]: v }, g)}
                onEnd={endGesture}
                trailing={
                  p.keyframable ? (
                    <KeyframeControl
                      clip={clip}
                      effectId={effect.effectId}
                      names={[p.name]}
                      at={at}
                    />
                  ) : undefined
                }
              />
            ))}
          </Section>
        )}
        {opacity && (
          <Section title={t("inspector.blend")}>
            <ParamRow
              effectId="core.opacity"
              name="opacity"
              effect={opacity}
              at={at}
              onChange={(v, g) => set("core.opacity", { opacity: v }, g)}
              onEnd={endGesture}
              trailing={
                <KeyframeControl clip={clip} effectId="core.opacity" names={["opacity"]} at={at} />
              }
            />
          </Section>
        )}
      </div>
    </div>
  );
}
