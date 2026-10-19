import type { Clip } from "@vx/shared-types";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { MAX_SPEED, MIN_SPEED, setClipSpeed } from "../../editor/commands/clips";
import { setClipParams } from "../../editor/commands/params";
import { selectRootSequence, useEditor } from "../../editor/store";
import { FLICKS_PER_SECOND } from "../../editor/time";
import { NumberField } from "../../ui/NumberField";
import { PropertyRow } from "../../ui/PropertyRow";
import { ResetButton } from "../../ui/ResetButton";
import { Section } from "../../ui/Section";
import { Slider } from "../../ui/Slider";
import { Switch } from "../../ui/Switch";
import { Tabs } from "../../ui/Tabs";
import type { NumberSpec } from "../../ui/value";

type MediaClip = Extract<Clip, { type: "media" }>;

const SPEED: NumberSpec = { min: MIN_SPEED, max: MAX_SPEED, step: 0.01, scale: "log" };

/**
 * Reiter „Geschw.“ (M5): konstante Geschwindigkeit 0,1×–100× (logarithmischer Regler) oder über die
 * gewünschte Dauer. Der Quellbereich bleibt gleich, die Länge folgt; Ton macht mit – mit beibehaltener
 * Tonhöhe (Standard) oder höher/tiefer. Kurven (Speed Ramp) folgen mit M5.2b.
 */
export function SpeedTab({ clip, audio }: { clip: MediaClip; audio?: MediaClip }) {
  const { t } = useTranslation();
  const [segment, setSegment] = useState<"normal" | "curve">("normal");
  const speed = clip.timeMap.kind === "constant" ? clip.timeMap.speed : 1;
  const span = clip.duration * speed; // Quellbereich (Flicks)
  const seconds = clip.duration / FLICKS_PER_SECOND;
  // Tonhöhe beibehalten: Einstellung des Tons (bei Videos der eingebettete/verknüpfte Ton).
  const keepPitch =
    audio?.effects.find((e) => e.effectId === "core.volume")?.params.keepPitch?.value !== false;
  const setKeepPitch = (on: boolean) => {
    if (!audio) return;
    const { dispatch } = useEditor.getState();
    const seq = selectRootSequence(useEditor.getState());
    dispatch(setClipParams(seq.id, audio.id, "core.volume", { keepPitch: on }));
  };

  const set = (value: number, gesture?: string) => {
    const { dispatch } = useEditor.getState();
    const seq = selectRootSequence(useEditor.getState());
    dispatch(setClipSpeed(seq.id, [clip.id], value, useUi.getState().magnetic, gesture));
  };
  const end = () => useEditor.getState().endGesture();
  // Dauer eingeben → Tempo daraus (gleicher Quellbereich in der neuen Zeit)
  const setDuration = (s: number) => {
    if (s > 0) set(span / (s * FLICKS_PER_SECOND), "duration");
  };

  return (
    <>
      <Tabs
        className="inspector__segment"
        ariaLabel={t("inspector.tabSpeed")}
        value={segment}
        onChange={setSegment}
        items={[
          { value: "normal", label: t("inspector.speedNormal") },
          { value: "curve", label: t("inspector.speedCurve"), disabled: true },
        ]}
      />
      <Section
        title={t("inspector.speed")}
        actions={<ResetButton isDefault={speed === 1} onReset={() => set(1)} />}
      >
        <PropertyRow label={t("inspector.speed")} layout="stacked">
          <Slider
            value={speed}
            spec={SPEED}
            defaultValue={1}
            detents={[1]}
            ariaLabel={t("inspector.speed")}
            onChange={(v) => set(v, "speed")}
            onChangeEnd={end}
          />
          <NumberField
            value={speed}
            spec={SPEED}
            unit="x"
            ariaLabel={t("inspector.speed")}
            onChange={(v) => set(v, "speed")}
            onChangeEnd={end}
          />
        </PropertyRow>
        <PropertyRow label={t("inspector.duration")}>
          <NumberField
            value={seconds}
            spec={{
              min: span / MAX_SPEED / FLICKS_PER_SECOND,
              max: span / MIN_SPEED / FLICKS_PER_SECOND,
              step: 0.01,
            }}
            unit="s"
            ariaLabel={t("inspector.duration")}
            onChange={setDuration}
            onChangeEnd={end}
          />
        </PropertyRow>
        <PropertyRow label={t("inspector.keepPitch")} layout="split" disabled={!audio}>
          <Switch
            checked={keepPitch}
            onChange={setKeepPitch}
            ariaLabel={t("inspector.keepPitch")}
            disabled={!audio}
          />
        </PropertyRow>
      </Section>
    </>
  );
}
