import type { Clip, EffectInstance, ParamValue } from "@vx/shared-types";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { isAnimated, setClipParams, setEffectEnabled } from "../../editor/commands/params";
import { selectRootSequence, useEditor } from "../../editor/store";
import { Dial } from "../../ui/Dial";
import { IconButton } from "../../ui/IconButton";
import { KeyframeButton } from "../../ui/KeyframeButton";
import { NumberField } from "../../ui/NumberField";
import { PropertyRow } from "../../ui/PropertyRow";
import { ResetButton } from "../../ui/ResetButton";
import { Section } from "../../ui/Section";
import { Slider } from "../../ui/Slider";
import { Switch } from "../../ui/Switch";
import { Tabs } from "../../ui/Tabs";
import type { NumberSpec } from "../../ui/value";

type MediaClip = Extract<Clip, { type: "media" }>;
type Tab = "video" | "audio" | "speed" | "animation" | "adjust";

const SPEC = {
  scale: { min: 0, max: 500, step: 1 },
  position: { min: -10000, max: 10000, step: 1 },
  rotation: { min: -36000, max: 36000, step: 0.01 },
  opacity: { min: 0, max: 100, step: 1 },
  volume: { min: -60, max: 20, step: 0.1 },
} satisfies Record<string, NumberSpec>;

/** Was der Inspector bearbeitet: der Videoclip und/oder sein verknüpfter Ton (bzw. ein reiner Audioclip). */
function useTarget(selected: string[]): { video?: MediaClip; audio?: MediaClip } {
  const seq = useEditor(selectRootSequence);
  const clips = seq.tracks
    .flatMap((t) => t.clips)
    .filter((c): c is MediaClip => c.type === "media");
  const chosen = clips.filter((c) => selected.includes(c.id));
  const video = chosen.find((c) => c.stream === "video");
  const audio = video
    ? clips.find((c) => c.stream === "audio" && c.linkGroup && c.linkGroup === video.linkGroup)
    : chosen.find((c) => c.stream === "audio");
  return { video, audio };
}

const effectOf = (clip: MediaClip | undefined, id: string) =>
  clip?.effects.find((e) => e.effectId === id);
const num = (e: EffectInstance | undefined, p: string, fallback: number) => {
  const v = e?.params[p]?.value;
  return typeof v === "number" ? v : fallback;
};

/**
 * Inspector eines ausgewählten Clips (Vorlage 174745.png): Reiter, Segment „Einfach“, Abschnitte
 * „Verwandeln“ und „Mischung“ bzw. Ton. Feste Werte sind bearbeitbar (ein Ziehen = ein Undo-Schritt);
 * Keyframes, Masken und die übrigen Reiter folgen mit M4–M8.
 */
export function ClipInspector({ selected }: { selected: string[] }) {
  const { t } = useTranslation();
  const { video, audio } = useTarget(selected);
  const tabs: { value: Tab; label: string; disabled?: boolean }[] = [
    ...(video ? [{ value: "video" as const, label: t("inspector.tabVideo") }] : []),
    ...(audio ? [{ value: "audio" as const, label: t("inspector.tabAudio") }] : []),
    { value: "speed", label: t("inspector.tabSpeed") },
    ...(video ? [{ value: "animation" as const, label: t("inspector.tabAnimation") }] : []),
    ...(video ? [{ value: "adjust" as const, label: t("inspector.tabAdjust") }] : []),
  ];
  const [wanted, setTab] = useState<Tab>("video");
  const tab = tabs.some((x) => x.value === wanted) ? wanted : tabs[0].value;
  const later: Record<Tab, string> = {
    video: "",
    audio: "",
    speed: "M5",
    animation: "M8",
    adjust: "M6",
  };

  return (
    <div className="inspector">
      <header className="inspector__bar">
        <Tabs
          variant="text"
          ariaLabel={t("panels.inspector")}
          value={tab}
          onChange={setTab}
          items={tabs}
        />
      </header>
      <div className="inspector__body">
        {tab === "video" && video && <VideoTab clip={video} />}
        {tab === "audio" && audio && <AudioTab clip={audio} />}
        {later[tab] && (
          <p className="inspector__later">{t("inspector.comingWith", { milestone: later[tab] })}</p>
        )}
      </div>
      <footer className="inspector__footer">
        <button
          type="button"
          className="inspector__footer-button"
          disabled
          title={t("inspector.comingWith", { milestone: "M4" })}
        >
          {t("inspector.applyAll")}
        </button>
        <button
          type="button"
          className="inspector__footer-button inspector__footer-button--primary"
          disabled
          title={t("inspector.comingWith", { milestone: "M6" })}
        >
          {t("inspector.savePreset")}
        </button>
      </footer>
    </div>
  );
}

/** Ändern/Geste-beenden für einen Effekt eines Clips. */
function useParamEditor(clip: MediaClip, effectId: string) {
  const sequenceId = useEditor((s) => s.project.rootSequenceId);
  const dispatch = useEditor((s) => s.dispatch);
  const endGesture = useEditor((s) => s.endGesture);
  return {
    set: (values: Record<string, ParamValue>, gesture?: string) =>
      dispatch(setClipParams(sequenceId, clip.id, effectId, values, gesture)),
    end: endGesture,
    setEnabled: (enabled: boolean) =>
      dispatch(setEffectEnabled(sequenceId, clip.id, effectId, enabled)),
  };
}

/** Raute ‹◇› – Keyframes kommen mit M4; bis dahin sichtbar, aber ohne Funktion. */
function LaterKeyframe() {
  const noop = () => undefined;
  return (
    <KeyframeButton
      state="none"
      hasPrev={false}
      hasNext={false}
      onToggle={noop}
      onPrev={noop}
      onNext={noop}
      disabled
    />
  );
}

function VideoTab({ clip }: { clip: MediaClip }) {
  const { t } = useTranslation();
  const [segment, setSegment] = useState<"basic" | "mask">("basic");
  const tf = effectOf(clip, "core.transform");
  const op = effectOf(clip, "core.opacity");
  const transform = useParamEditor(clip, "core.transform");
  const blend = useParamEditor(clip, "core.opacity");
  const scale = num(tf, "scale", 1) * 100;
  const pos = tf?.params.position?.value;
  const [x, y] = Array.isArray(pos) && pos.length === 2 ? pos : [0, 0];
  const rotation = num(tf, "rotation", 0);
  const opacity = num(op, "opacity", 1) * 100;
  const animated = (p: string) => isAnimated(tf, p);
  const isDefault = scale === 100 && x === 0 && y === 0 && rotation === 0;
  const later = t("inspector.comingWith", { milestone: "M4" });

  return (
    <>
      <Tabs
        className="inspector__segment"
        ariaLabel={t("inspector.tabVideo")}
        value={segment}
        onChange={setSegment}
        items={[
          { value: "basic", label: t("inspector.segBasic") },
          { value: "mask", label: t("inspector.segMask"), disabled: true },
        ]}
      />
      <Section
        title={t("inspector.transform")}
        actions={
          <>
            <ResetButton
              isDefault={isDefault}
              onReset={() => transform.set({ scale: 1, position: [0, 0], rotation: 0 })}
            />
            <LaterKeyframe />
          </>
        }
      >
        <PropertyRow label={t("inspector.size")} layout="stacked" trailing={<LaterKeyframe />}>
          <Slider
            value={scale}
            spec={SPEC.scale}
            defaultValue={100}
            detents={[100]}
            ariaLabel={t("inspector.size")}
            disabled={animated("scale")}
            onChange={(v) => transform.set({ scale: v / 100 }, "scale")}
            onChangeEnd={transform.end}
          />
          <NumberField
            value={scale}
            spec={SPEC.scale}
            unit="%"
            ariaLabel={t("inspector.size")}
            disabled={animated("scale")}
            onChange={(v) => transform.set({ scale: v / 100 }, "scale")}
            onChangeEnd={transform.end}
          />
        </PropertyRow>
        <PropertyRow label={t("inspector.uniformScale")} layout="split" disabled>
          <span title={later}>
            <Switch
              checked
              onChange={() => undefined}
              ariaLabel={t("inspector.uniformScale")}
              disabled
            />
          </span>
        </PropertyRow>
        <PropertyRow label={t("inspector.position")} trailing={<LaterKeyframe />}>
          <NumberField
            value={x}
            spec={SPEC.position}
            prefix="X"
            size={4}
            ariaLabel={`${t("inspector.position")} X`}
            disabled={animated("position")}
            onChange={(v) => transform.set({ position: [v, y] }, "position")}
            onChangeEnd={transform.end}
          />
          <NumberField
            value={y}
            spec={SPEC.position}
            prefix="Y"
            size={4}
            ariaLabel={`${t("inspector.position")} Y`}
            disabled={animated("position")}
            onChange={(v) => transform.set({ position: [x, v] }, "position")}
            onChangeEnd={transform.end}
          />
        </PropertyRow>
        <PropertyRow label={t("inspector.rotate")} trailing={<LaterKeyframe />}>
          <NumberField
            value={rotation}
            spec={SPEC.rotation}
            unit="°"
            ariaLabel={t("inspector.rotate")}
            disabled={animated("rotation")}
            onChange={(v) => transform.set({ rotation: v }, "rotation")}
            onChangeEnd={transform.end}
          />
          <Dial
            value={rotation}
            ariaLabel={t("inspector.rotate")}
            disabled={animated("rotation")}
            onChange={(v) => transform.set({ rotation: v }, "rotation")}
            onChangeEnd={transform.end}
          />
        </PropertyRow>
        <div className="inspector__align" role="group" aria-label={t("inspector.align")}>
          {[
            AlignStartVertical,
            AlignCenterVertical,
            AlignEndVertical,
            AlignStartHorizontal,
            AlignCenterHorizontal,
            AlignEndHorizontal,
          ].map((icon, i) => (
            <IconButton
              key={i}
              icon={icon}
              size="sm"
              label={`${t("inspector.align")} – ${later}`}
              disabled
            />
          ))}
        </div>
      </Section>
      <Section
        title={t("inspector.blend")}
        enabled={op?.enabled ?? true}
        onEnabledChange={blend.setEnabled}
        actions={
          <>
            <ResetButton isDefault={opacity === 100} onReset={() => blend.set({ opacity: 1 })} />
            <LaterKeyframe />
          </>
        }
      >
        <PropertyRow label={t("inspector.opacity")} layout="stacked" trailing={<LaterKeyframe />}>
          <Slider
            value={opacity}
            spec={SPEC.opacity}
            defaultValue={100}
            ariaLabel={t("inspector.opacity")}
            disabled={isAnimated(op, "opacity")}
            onChange={(v) => blend.set({ opacity: v / 100 }, "opacity")}
            onChangeEnd={blend.end}
          />
          <NumberField
            value={opacity}
            spec={SPEC.opacity}
            unit="%"
            ariaLabel={t("inspector.opacity")}
            disabled={isAnimated(op, "opacity")}
            onChange={(v) => blend.set({ opacity: v / 100 }, "opacity")}
            onChangeEnd={blend.end}
          />
        </PropertyRow>
      </Section>
    </>
  );
}

function AudioTab({ clip }: { clip: MediaClip }) {
  const { t } = useTranslation();
  const vol = effectOf(clip, "core.volume");
  const volume = useParamEditor(clip, "core.volume");
  const gainDb = num(vol, "gainDb", 0);
  const later = t("inspector.comingWith", { milestone: "M4" });
  return (
    <Section
      title={t("inspector.segBasic")}
      actions={
        <>
          <ResetButton isDefault={gainDb === 0} onReset={() => volume.set({ gainDb: 0 })} />
          <LaterKeyframe />
        </>
      }
    >
      <PropertyRow label={t("inspector.volume")} layout="stacked" trailing={<LaterKeyframe />}>
        <Slider
          value={gainDb}
          spec={SPEC.volume}
          defaultValue={0}
          detents={[0]}
          origin={0}
          ariaLabel={t("inspector.volume")}
          disabled={isAnimated(vol, "gainDb")}
          onChange={(v) => volume.set({ gainDb: v }, "gainDb")}
          onChangeEnd={volume.end}
        />
        <NumberField
          value={gainDb}
          spec={SPEC.volume}
          unit="dB"
          ariaLabel={t("inspector.volume")}
          disabled={isAnimated(vol, "gainDb")}
          onChange={(v) => volume.set({ gainDb: v }, "gainDb")}
          onChangeEnd={volume.end}
        />
      </PropertyRow>
      <PropertyRow label={t("inspector.fadeIn")} disabled>
        <span title={later}>
          <NumberField
            value={0}
            spec={{ min: 0, max: 60, step: 0.1 }}
            unit="s"
            ariaLabel={t("inspector.fadeIn")}
            onChange={() => undefined}
            disabled
          />
        </span>
      </PropertyRow>
      <PropertyRow label={t("inspector.fadeOut")} disabled>
        <span title={later}>
          <NumberField
            value={0}
            spec={{ min: 0, max: 60, step: 0.1 }}
            unit="s"
            ariaLabel={t("inspector.fadeOut")}
            onChange={() => undefined}
            disabled
          />
        </span>
      </PropertyRow>
    </Section>
  );
}
