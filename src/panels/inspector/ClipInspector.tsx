import { InfoTip } from "../../ui/InfoTip";
import {
  isAdjustmentClip,
  isFxClip,
  isStickerClip,
  isTextClip,
} from "../../editor/commands/timeline";
import { StickerInspector } from "./StickerInspector";
import { MotionInspector } from "./MotionInspector";
import { isMotionClip } from "../../editor/motion";
import { ClipEffects, FxInspector } from "./FxInspector";
import { canHoldImageEffect } from "../../editor/commands/fx";
import { TextInspector } from "./TextInspector";
import { LOUDNESS_TARGETS, loudnessClips, setLoudnessTarget } from "../../editor/commands/loudness";
import { Select } from "../../ui/Select";
import { CommandTextButton } from "../../app/commands/CommandButton";
import { effectOf, paramLabelOf, useParamEditor } from "./use-param-editor";
import { useUi } from "../../app/ui-store";
import { useCommand } from "../../app/commands/useCommand";
import { Tooltip } from "../../ui/Tooltip";
import type { Clip } from "@vx/shared-types";
import {
  RefreshCw,
  FlipHorizontal,
  FlipVertical,
  type LucideIcon,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { alignClip, type Alignment } from "../../editor/transform-actions";
import { paramSpec } from "../../engine/effects";
import { evaluateParam } from "../../engine/params";
import { useCore } from "../../engine/useCore";
import { selectRootSequence, useEditor } from "../../editor/store";
import { IconButton } from "../../ui/IconButton";
import { PropertyRow } from "../../ui/PropertyRow";
import { ResetButton } from "../../ui/ResetButton";
import { Section } from "../../ui/Section";
import { Switch } from "../../ui/Switch";
import { Tabs } from "../../ui/Tabs";
import { useClipTime } from "./clip-time";
import { KeyframeControl } from "./KeyframeControl";
import { ParamRow } from "./ParamRow";
import { AnimationTab } from "./AnimationTab";
import { MaskSegment } from "./MaskSegment";
import { SpeedTab } from "./SpeedTab";
import { defaultsOf, isAtDefault } from "./param-utils";

type MediaClip = Extract<Clip, { type: "media" }>;
type Tab = "video" | "audio" | "speed" | "animation" | "adjust";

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

/**
 * Inspector eines ausgewählten Clips (Vorlage 174745.png): Reiter, Segment „Einfach“, Abschnitte
 * „Verwandeln“ und „Mischung“ bzw. Ton. Feste Werte sind bearbeitbar (ein Ziehen = ein Undo-Schritt);
 * Keyframes, Masken und die übrigen Reiter folgen mit M4–M8.
 */
export function ClipInspector({ selected }: { selected: string[] }) {
  const seq = useEditor(selectRootSequence);
  const adjustment = seq.tracks
    .flatMap((t) => t.clips)
    .find((c) => selected.includes(c.id) && isAdjustmentClip(c));
  const text = seq.tracks
    .flatMap((t) => t.clips)
    .find((c) => selected.includes(c.id) && isTextClip(c));
  if (text && text.type === "generator") return <TextInspector clip={text} />;
  const sticker = seq.tracks
    .flatMap((t) => t.clips)
    .find((c) => selected.includes(c.id) && isStickerClip(c));
  if (sticker && sticker.type === "generator") return <StickerInspector clip={sticker} />;
  const motion = seq.tracks
    .flatMap((t) => t.clips)
    .find((c) => selected.includes(c.id) && isMotionClip(c));
  if (motion && motion.type === "generator") return <MotionInspector clip={motion} />;
  const fx = seq.tracks.flatMap((t) => t.clips).find((c) => selected.includes(c.id) && isFxClip(c));
  if (fx) return <FxInspector clip={fx} />;
  return adjustment ? (
    <AdjustmentInspector clip={adjustment} />
  ) : (
    <MediaInspector selected={selected} />
  );
}

/**
 * Inspector eines Anpassungsclips: Mischung (Deckkraft, mit der seine Farbkorrektur über das Bild
 * darunter gelegt wird) und Anpassen – dieselben Werkzeuge wie für Videoclips.
 */
function AdjustmentInspector({ clip }: { clip: Clip }) {
  const { t, i18n } = useTranslation();
  const at = useClipTime(clip);
  const blend = useParamEditor(clip, "core.opacity", at);
  const op = effectOf(clip, "core.opacity");
  return (
    <div className="inspector">
      <header className="inspector__bar">
        <Tabs
          variant="text"
          ariaLabel={t("panels.inspector")}
          value="adjust"
          onChange={() => {}}
          items={[{ value: "adjust", label: t("inspector.tabAdjust") }]}
        />
      </header>
      <div className="inspector__body">
        <Section title={paramLabelOf("core.opacity", i18n.language)}>
          <ParamRow
            effectId="core.opacity"
            name="opacity"
            effect={op}
            at={at}
            onChange={(v, g) => blend.set({ opacity: v }, g)}
            onEnd={blend.end}
            trailing={
              <KeyframeControl clip={clip} effectId="core.opacity" names={["opacity"]} at={at} />
            }
          />
        </Section>
        <AdjustTab />
      </div>
    </div>
  );
}

/** Inspector der ausgewählten Medienclips (Video und/oder Ton). */
function MediaInspector({ selected }: { selected: string[] }) {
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
    speed: "",
    animation: "",
    adjust: "",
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
        {tab === "speed" && (video ?? audio) && (
          <SpeedTab clip={(video ?? audio) as MediaClip} audio={audio} />
        )}
        {tab === "adjust" && video && <AdjustTab />}
        {tab === "animation" && video && <AnimationTab clip={video} />}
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
        {tab === "speed" || tab === "adjust" ? (
          <SavePresetButton
            command={tab === "speed" ? "speed.savePreset" : "color.savePreset"}
            label={t("inspector.savePreset")}
          />
        ) : (
          <button
            type="button"
            className="inspector__footer-button inspector__footer-button--primary"
            disabled
            title={t("inspector.comingWith", { milestone: "M6" })}
          >
            {t("inspector.savePreset")}
          </button>
        )}
      </footer>
    </div>
  );
}

/** Fußleisten-Knopf im Reiter „Geschw.“: eigene Kurven-Vorlage speichern (Befehl `speed.savePreset`). */
function SavePresetButton({ label, command }: { label: string; command: string }) {
  const cmd = useCommand(command);
  return (
    <Tooltip label={cmd.label} shortcut={cmd.shortcut}>
      <button
        type="button"
        className="inspector__footer-button inspector__footer-button--primary"
        disabled={!cmd.enabled}
        onClick={cmd.run}
      >
        {label}
      </button>
    </Tooltip>
  );
}

/** Reset im Abschnitt „Verwandeln“: alle Werte inkl. Schalter. */
const TRANSFORM_ALL = ["scale", "scaleY", "uniformScale", "position", "rotation", "flipX", "flipY"];

/** Reset im Audio-Abschnitt: Lautstärke und Blenden. */
const VOLUME_ALL = ["gainDb", "fadeIn", "fadeOut"];

/** Clip-Stil (Ecken, Rand, Schatten): Effekt entsteht mit der ersten Änderung. */
const STYLE = "core.style";
const STYLE_PARAMS = [
  "radius",
  "borderWidth",
  "borderColor",
  "shadowOpacity",
  "shadowColor",
  "shadowBlur",
  "shadowOffset",
];

/** Zuschneiden: Anteile links/oben/rechts/unten (im Manifest Teil von `core.transform`). */
const CROP = ["cropLeft", "cropTop", "cropRight", "cropBottom"];

const ALIGN: { mode: Alignment; icon: LucideIcon; key: string }[] = [
  { mode: "left", icon: AlignStartVertical, key: "inspector.alignLeft" },
  { mode: "hcenter", icon: AlignCenterVertical, key: "inspector.alignHCenter" },
  { mode: "right", icon: AlignEndVertical, key: "inspector.alignRight" },
  { mode: "top", icon: AlignStartHorizontal, key: "inspector.alignTop" },
  { mode: "vcenter", icon: AlignCenterHorizontal, key: "inspector.alignVCenter" },
  { mode: "bottom", icon: AlignEndHorizontal, key: "inspector.alignBottom" },
];

/** Reiter Video: Segmente Einfach und Maske. */
export function VideoTab({ clip }: { clip: Clip }) {
  const { t } = useTranslation();
  const [segment, setSegment] = useState<"basic" | "mask" | "fx">("basic");
  return (
    <>
      <Tabs
        className="inspector__segment"
        ariaLabel={t("inspector.tabVideo")}
        value={segment}
        onChange={setSegment}
        items={[
          { value: "basic", label: t("inspector.segBasic") },
          { value: "mask", label: t("inspector.segMask") },
          ...(canHoldImageEffect(clip)
            ? [{ value: "fx" as const, label: t("inspector.segFx") }]
            : []),
        ]}
      />
      {segment === "mask" ? (
        <MaskSegment clip={clip} />
      ) : segment === "fx" ? (
        <ClipEffects clip={clip} />
      ) : (
        <VideoBasic clip={clip} />
      )}
    </>
  );
}

/** Video → Einfach: Verwandeln, Zuschneiden (abschaltbar, z. B. für Text), Mischung. */
export function VideoBasic({ clip, crop = true }: { clip: Clip; crop?: boolean }) {
  const { t, i18n } = useTranslation();
  const tf = effectOf(clip, "core.transform");
  const op = effectOf(clip, "core.opacity");
  const at = useClipTime(clip);
  const transform = useParamEditor(clip, "core.transform", at);
  const blend = useParamEditor(clip, "core.opacity", at);
  const style = useParamEditor(clip, STYLE, at);
  const st = effectOf(clip, STYLE);
  const keyframes = (effectId: string, names: string[]) => (
    <KeyframeControl clip={clip} effectId={effectId} names={names} at={at} />
  );
  const title = (id: string) => paramLabelOf(id, i18n.language);
  const core = useCore();
  const value = (name: string) =>
    evaluateParam(core, tf?.params[name], paramSpec("core.transform", name).default, at);
  const uniform = value("uniformScale") !== false;
  const flipX = value("flipX") === true;
  const flipY = value("flipY") === true;
  const scaleNow = value("scale");
  const animatable = uniform
    ? ["scale", "position", "rotation"]
    : ["scale", "scaleY", "position", "rotation"];

  return (
    <>
      <Section
        title={title("core.transform")}
        actions={
          <>
            <ResetButton
              isDefault={isAtDefault("core.transform", tf, TRANSFORM_ALL)}
              onReset={() => transform.set(defaultsOf("core.transform", TRANSFORM_ALL))}
            />
            {keyframes("core.transform", animatable)}
          </>
        }
      >
        <ParamRow
          effectId="core.transform"
          name="scale"
          label={uniform ? undefined : t("inspector.scaleX")}
          effect={tf}
          at={at}
          onChange={(v, g) => transform.set({ scale: v }, g)}
          onEnd={transform.end}
          trailing={keyframes("core.transform", ["scale"])}
        />
        {!uniform && (
          <ParamRow
            effectId="core.transform"
            name="scaleY"
            effect={tf}
            at={at}
            onChange={(v, g) => transform.set({ scaleY: v }, g)}
            onEnd={transform.end}
            trailing={keyframes("core.transform", ["scaleY"])}
          />
        )}
        <PropertyRow label={t("inspector.uniformScale")} layout="split">
          <Switch
            checked={uniform}
            // Ausschalten: Y übernimmt den aktuellen Wert, damit das Bild nicht springt.
            onChange={(on) =>
              transform.set(on ? { uniformScale: true } : { uniformScale: false, scaleY: scaleNow })
            }
            ariaLabel={t("inspector.uniformScale")}
          />
        </PropertyRow>
        {["position", "rotation"].map((name) => (
          <ParamRow
            key={name}
            effectId="core.transform"
            name={name}
            effect={tf}
            at={at}
            onChange={(v, g) => transform.set({ [name]: v }, g)}
            onEnd={transform.end}
            trailing={keyframes("core.transform", [name])}
          />
        ))}
        <div className="inspector__align" role="group" aria-label={t("inspector.align")}>
          {ALIGN.map(({ mode, icon, key }) => (
            <IconButton
              key={mode}
              icon={icon}
              size="sm"
              label={t(key)}
              onClick={() => alignClip(clip.id, mode)}
            />
          ))}
          <span className="inspector__align-gap" />
          <IconButton
            icon={FlipHorizontal}
            size="sm"
            label={t("cmd.clip.flipHorizontal")}
            active={flipX}
            onClick={() => transform.set({ flipX: !flipX })}
          />
          <IconButton
            icon={FlipVertical}
            size="sm"
            label={t("cmd.clip.flipVertical")}
            active={flipY}
            onClick={() => transform.set({ flipY: !flipY })}
          />
        </div>
      </Section>
      {crop && (
        <Section
          title={t("inspector.crop")}
          actions={
            <>
              <ResetButton
                isDefault={isAtDefault("core.transform", tf, CROP)}
                onReset={() => transform.set(defaultsOf("core.transform", CROP))}
              />
              {keyframes("core.transform", CROP)}
            </>
          }
        >
          {CROP.map((name) => (
            <ParamRow
              key={name}
              effectId="core.transform"
              name={name}
              effect={tf}
              at={at}
              onChange={(v, g) => transform.set({ [name]: v }, g)}
              onEnd={transform.end}
              trailing={keyframes("core.transform", [name])}
            />
          ))}
        </Section>
      )}
      <Section
        title={title("core.opacity")}
        enabled={op?.enabled ?? true}
        onEnabledChange={blend.setEnabled}
        actions={
          <>
            <ResetButton
              isDefault={isAtDefault("core.opacity", op, ["opacity"])}
              onReset={() => blend.set(defaultsOf("core.opacity", ["opacity"]))}
            />
            {keyframes("core.opacity", ["opacity"])}
          </>
        }
      >
        <ParamRow
          effectId="core.opacity"
          name="opacity"
          effect={op}
          at={at}
          onChange={(v, g) => blend.set({ opacity: v }, g)}
          onEnd={blend.end}
          trailing={keyframes("core.opacity", ["opacity"])}
        />
      </Section>
      {crop && (
        <Section
          title={title(STYLE)}
          enabled={st?.enabled ?? true}
          onEnabledChange={style.setEnabled}
          actions={
            <>
              <ResetButton
                isDefault={isAtDefault(STYLE, st, STYLE_PARAMS)}
                onReset={() => style.set(defaultsOf(STYLE, STYLE_PARAMS))}
              />
              {keyframes(STYLE, STYLE_PARAMS)}
            </>
          }
        >
          {STYLE_PARAMS.map((name) => (
            <ParamRow
              key={name}
              effectId={STYLE}
              name={name}
              effect={st}
              at={at}
              onChange={(v, g) => style.set({ [name]: v }, g)}
              onEnd={style.end}
              trailing={keyframes(STYLE, [name])}
            />
          ))}
        </Section>
      )}
    </>
  );
}

/**
 * Reiter „Anpassen“: die Farbkorrektur lebt im Farb-Workspace (Grade-Ebenen, Pipetten, Scopes) –
 * hier nur der Weg dorthin.
 */
function AdjustTab() {
  return (
    <div className="inspector__color-link">
      <CommandTextButton id="color.openWorkspace" variant="primary" />
    </div>
  );
}

function AudioTab({ clip }: { clip: MediaClip }) {
  return (
    <>
      <AudioBasic clip={clip} />
      <LoudnessSection clip={clip} />
    </>
  );
}

function AudioBasic({ clip }: { clip: MediaClip }) {
  const { t } = useTranslation();
  const vol = effectOf(clip, "core.volume");
  const at = useClipTime(clip);
  const volume = useParamEditor(clip, "core.volume", at);
  const keyframes = (
    <KeyframeControl clip={clip} effectId="core.volume" names={["gainDb"]} at={at} />
  );
  return (
    <Section
      title={t("inspector.segBasic")}
      actions={
        <>
          <ResetButton
            isDefault={isAtDefault("core.volume", vol, VOLUME_ALL)}
            onReset={() => volume.set(defaultsOf("core.volume", VOLUME_ALL))}
          />
          {keyframes}
        </>
      }
    >
      <ParamRow
        effectId="core.volume"
        name="gainDb"
        effect={vol}
        at={at}
        onChange={(v, g) => volume.set({ gainDb: v }, g)}
        onEnd={volume.end}
        trailing={keyframes}
      />
      {["fadeIn", "fadeOut"].map((name) => (
        <ParamRow
          key={name}
          effectId="core.volume"
          name={name}
          effect={vol}
          at={at}
          onChange={(v, g) => volume.set({ [name]: v }, g)}
          onEnd={volume.end}
        />
      ))}
    </Section>
  );
}

/**
 * Audio → „Lautstärke anpassen“ (Vorlage 095531): Häkchen = Befehl `audio.normalizeLoudness` (misst
 * alle gewählten Clips nach EBU R128), darunter Zielwert, Messwert und die Angleichung in dB –
 * gerechnet von vx-core (`normalizeGainDb`), wie Wiedergabe und Export.
 */
function LoudnessSection({ clip }: { clip: MediaClip }) {
  const { t } = useTranslation();
  const cmd = useCommand("audio.normalizeLoudness");
  const remeasure = useCommand("audio.remeasureLoudness");
  const core = useCore();
  const seq = useEditor(selectRootSequence);
  const dispatch = useEditor((s) => s.dispatch);
  const selected = useUi((s) => s.selectedClips);
  const vol = effectOf(clip, "core.volume");
  const num = (name: string, fallback: number) => {
    const v = vol?.params[name]?.value;
    return typeof v === "number" ? v : fallback;
  };
  const on = vol?.params.normalize?.value === true;
  const target = num("targetLufs", -14);
  const lufs = num("measuredLufs", -99);
  const peak = num("measuredPeak", -99);
  const gain = core ? core.normalizeGainDb(lufs, peak, target) : 0;
  const fmt = (n: number) =>
    n.toLocaleString(undefined, { maximumFractionDigits: 1 }).replace("-", "−");
  return (
    <Section
      title={t("inspector.loudness")}
      enabled={cmd.checked ?? false}
      onEnabledChange={() => cmd.run()}
      actions={
        <>
          <InfoTip text={t("inspector.loudnessInfo")} />
          {on && (
            <IconButton
              icon={RefreshCw}
              size="sm"
              label={remeasure.label}
              disabled={!remeasure.enabled}
              onClick={remeasure.run}
            />
          )}
        </>
      }
    >
      {on && (
        <>
          <PropertyRow label={t("inspector.loudnessTarget")}>
            <Select
              value={String(target)}
              ariaLabel={t("inspector.loudnessTarget")}
              options={LOUDNESS_TARGETS.map((v) => ({
                value: String(v),
                label: t(`inspector.loudnessTargets.${-v}`),
              }))}
              onChange={(v) =>
                dispatch(
                  setLoudnessTarget(
                    seq.id,
                    loudnessClips(seq, selected).map((c) => c.id),
                    Number(v),
                  ),
                )
              }
            />
          </PropertyRow>
          <PropertyRow label={t("inspector.loudnessMeasured")}>
            <span className="inspector__readout">
              {lufs > -90
                ? `${fmt(lufs)} LUFS · ${t("inspector.loudnessPeak")} ${fmt(peak)} dBTP → ${
                    gain >= 0 ? "+" : ""
                  }${fmt(gain)} dB`
                : t("inspector.loudnessUnmeasured")}
            </span>
          </PropertyRow>
        </>
      )}
    </Section>
  );
}
