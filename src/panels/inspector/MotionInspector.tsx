import type { Clip, EffectInstance, ParamValue } from "@vx/shared-types";
import { Check } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { setGeneratorParams } from "../../editor/commands/params";
import {
  compileMotion,
  declToSpec,
  defaultMotionScript,
  MOTION_GENERATOR,
  SCRIPT_PARAM,
} from "../../editor/motion";
import { hasSoundCues } from "../../editor/motion-sounds";
import { selectRootSequence, useEditor } from "../../editor/store";
import { motionErrors } from "../../engine/preview-engine";
import { useCore } from "../../engine/useCore";
import { Button } from "../../ui/Button";
import { CommandButton } from "../../app/commands/CommandButton";
import { InfoTip } from "../../ui/InfoTip";
import { PropertyRow } from "../../ui/PropertyRow";
import { Section } from "../../ui/Section";
import { Tabs } from "../../ui/Tabs";
import { AnimationTab } from "./AnimationTab";
import { useClipTime } from "./clip-time";
import { VideoTab } from "./ClipInspector";
import { ParamRow } from "./ParamRow";

type GeneratorClip = Extract<Clip, { type: "generator" }>;
type Tab = "motion" | "video" | "animation";

/**
 * Inspector eines Motion-Graphics-Clips: die Einstellungen, die das Skript meldet (Regler, wie
 * Manifest-Parameter), das Skript selbst (ändern + übernehmen), dazu Video und Animation.
 */
export function MotionInspector({ clip }: { clip: GeneratorClip }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>("motion");
  return (
    <div className="inspector">
      <header className="inspector__bar">
        <Tabs
          variant="text"
          ariaLabel={t("panels.inspector")}
          value={tab}
          onChange={setTab}
          items={[
            { value: "motion", label: t("motion.tab") },
            { value: "video", label: t("inspector.tabVideo") },
            { value: "animation", label: t("inspector.tabAnimation") },
          ]}
        />
      </header>
      <div className="inspector__body">
        {tab === "motion" && <MotionTab key={clip.id} clip={clip} />}
        {tab === "video" && <VideoTab clip={clip} />}
        {tab === "animation" && <AnimationTab clip={clip} />}
      </div>
    </div>
  );
}

function MotionTab({ clip }: { clip: GeneratorClip }) {
  const { t } = useTranslation();
  const core = useCore();
  const seq = useEditor(selectRootSequence);
  const dispatch = useEditor((s) => s.dispatch);
  const endGesture = useEditor((s) => s.endGesture);
  const at = useClipTime(clip);
  const value = clip.params[SCRIPT_PARAM]?.value;
  const script = typeof value === "string" ? value : defaultMotionScript();
  const [draft, setDraft] = useState(script);
  const compiled = useMemo(() => (core ? compileMotion(core, script) : null), [core, script]);
  const draftCheck = useMemo(
    () => (core && draft !== script ? compileMotion(core, draft) : null),
    [core, draft, script],
  );
  // ParamRow liest Werte aus einer Effekt-Instanz – die Generator-Parameter als solche.
  const effect: EffectInstance = {
    id: clip.id,
    effectId: MOTION_GENERATOR,
    effectVersion: 1,
    enabled: true,
    params: clip.params,
  };
  const apply = () => {
    if (draftCheck && !draftCheck.ok) return;
    dispatch(setGeneratorParams(seq.id, clip.id, { [SCRIPT_PARAM]: draft }));
    endGesture();
  };
  const runtimeError = motionErrors.get(script);
  const error = draftCheck && !draftCheck.ok ? draftCheck.error : null;
  return (
    <>
      {compiled?.ok && compiled.params.length > 0 && (
        <Section title={t("motion.settings")}>
          {compiled.params.map((d) =>
            d.kind === "text" ? (
              <MotionTextRow
                key={d.name}
                label={d.label ?? d.name}
                value={textValue(clip, d.name, d.default)}
                onChange={(v) =>
                  dispatch(setGeneratorParams(seq.id, clip.id, { [d.name]: v }, `text:${d.name}`))
                }
                onEnd={endGesture}
              />
            ) : (
              <ParamRow
                key={d.name}
                effectId={MOTION_GENERATOR}
                name={d.name}
                spec={declToSpec(d)}
                effect={effect}
                at={at}
                onChange={(v, g) =>
                  dispatch(setGeneratorParams(seq.id, clip.id, { [d.name]: v }, g, at ?? undefined))
                }
                onEnd={endGesture}
              />
            ),
          )}
        </Section>
      )}
      <Section title={t("motion.script")} actions={<InfoTip text={t("motion.scriptInfo")} />}>
        <textarea
          className="motion-script"
          spellCheck={false}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Strg+Enter übernimmt; andere Tasten bleiben im Feld (kein globales Kürzel).
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              apply();
            }
            e.stopPropagation();
          }}
        />
        {(error ?? (compiled && !compiled.ok ? compiled.error : null)) && (
          <p className="motion-script__error" role="alert">
            {(error ?? (compiled && !compiled.ok ? compiled.error : null))?.message}
          </p>
        )}
        {!error && runtimeError && draft === script && (
          <p className="motion-script__error" role="alert">
            {runtimeError}
          </p>
        )}
        <div className="motion-script__actions">
          <CommandButton id="motion.saveTemplate" />
          {hasSoundCues(script) && <CommandButton id="motion.addSounds" />}
          <Button
            variant="primary"
            icon={Check}
            disabled={draft === script || (draftCheck !== null && !draftCheck.ok)}
            onClick={apply}
          >
            {t("motion.apply")}
          </Button>
        </div>
      </Section>
    </>
  );
}

function textValue(clip: GeneratorClip, name: string, fallback: ParamValue): string {
  const v = clip.params[name]?.value ?? fallback;
  return typeof v === "string" ? v : "";
}

/** Freier Text einer Skript-Einstellung (Tippen = ein Undo-Schritt bis zum Verlassen des Felds). */
function MotionTextRow({
  label,
  value,
  onChange,
  onEnd,
}: {
  label: string;
  value: string;
  onChange(v: string): void;
  onEnd(): void;
}) {
  return (
    <PropertyRow label={label} layout="stacked">
      <input
        className="motion-text-input"
        value={value}
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onEnd}
        onKeyDown={(e) => e.stopPropagation()}
      />
    </PropertyRow>
  );
}
