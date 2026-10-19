import type { Clip } from "@vx/shared-types";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { MAX_SPEED, MIN_SPEED, setClipCurve, setClipSpeed } from "../../editor/commands/clips";
import {
  SPEED_PRESETS,
  matchingPreset,
  presetPoints,
  type PresetPoint,
} from "../../editor/speed-presets";
import { averageSpeed, sourceSpan } from "../../editor/timemap";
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
import { Tile, TileGroup } from "../../ui/Tile";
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
  const isCurve = clip.timeMap.kind === "curve";
  const [segment, setSegment] = useState<"normal" | "curve">(isCurve ? "curve" : "normal");
  const speed = averageSpeed(clip); // bei einer Kurve: mittleres Tempo
  const span = sourceSpan(clip.timeMap, clip.duration); // Quellbereich (Flicks)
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
  const preset = matchingPreset(clip);
  const setCurve = (id: string, points: readonly PresetPoint[]) => {
    const { dispatch } = useEditor.getState();
    const seq = selectRootSequence(useEditor.getState());
    const input = { points: presetPoints(points), basePresetId: id };
    dispatch(setClipCurve(seq.id, [clip.id], input, useUi.getState().magnetic));
  };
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
          { value: "curve", label: t("inspector.speedCurve") },
        ]}
      />
      {segment === "curve" && (
        <Section
          title={t("inspector.speedCurve")}
          actions={
            <ResetButton
              isDefault={!isCurve}
              onReset={() => set(1)} // zurück auf festes Tempo 1×
            />
          }
        >
          <TileGroup ariaLabel={t("inspector.speedCurve")}>
            <Tile label={t("speedPresets.none")} selected={!isCurve} onSelect={() => set(speed)}>
              <CurveArt
                points={[
                  { x: 0, speed: 1 },
                  { x: 1, speed: 1 },
                ]}
              />
            </Tile>
            {SPEED_PRESETS.map((p) => (
              <Tile
                key={p.id}
                label={t(`speedPresets.${p.id}`)}
                selected={preset === p.id}
                onSelect={() => setCurve(p.id, p.points)}
              >
                <CurveArt points={p.points} />
              </Tile>
            ))}
          </TileGroup>
          <PropertyRow label={t("inspector.duration")}>
            <span className="speed__duration">{seconds.toFixed(2)} s</span>
          </PropertyRow>
          <p className="inspector__hint">{t("inspector.curveHint")}</p>
        </Section>
      )}
      {segment === "normal" && (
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
      )}
    </>
  );
}

/** Kleine Kurvengrafik einer Vorlage: Tempo logarithmisch (0,1×–10× über die Höhe). */
function CurveArt({ points }: { points: readonly PresetPoint[] }) {
  const [w, h] = [56, 28];
  const y = (v: number) => h / 2 - (Math.log10(Math.min(10, Math.max(0.1, v))) * h) / 2.2;
  const d = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${(p.x * w).toFixed(1)},${y(p.speed).toFixed(1)}`)
    .join(" ");
  return (
    <svg className="speed-curve-art" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <line x1={0} x2={w} y1={h / 2} y2={h / 2} className="speed-curve-art__base" />
      <path d={d} className="speed-curve-art__line" />
    </svg>
  );
}
