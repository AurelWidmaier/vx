import type { Clip, EffectInstance, ParamValue } from "@vx/shared-types";
import { MoreHorizontal, Palette, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CommandButton, CommandTextButton } from "../../app/commands/CommandButton";
import { useCommand } from "../../app/commands/useCommand";
import { useUi } from "../../app/ui-store";
import { isAdjustmentClip } from "../../editor/commands/timeline";
import {
  canHoldGrade,
  editedParams,
  gradeLayers,
  moveGradeLayer,
} from "../../editor/commands/grade";
import { gradeRefOf } from "../../editor/grade-actions";
import { selectRootSequence, useEditor } from "../../editor/store";
import { paramSpec } from "../../engine/effects";
import { evaluateParam } from "../../engine/params";
import { useCore } from "../../engine/useCore";
import { EmptyState } from "../../ui/Feedback";
import { IconButton } from "../../ui/IconButton";
import { InfoTip } from "../../ui/InfoTip";
import { openMenuAt } from "../../ui/menu-store";
import { ResetButton } from "../../ui/ResetButton";
import { Section } from "../../ui/Section";
import { useClipTime } from "../inspector/clip-time";
import { KeyframeControl } from "../inspector/KeyframeControl";
import { MaskSegment } from "../inspector/MaskSegment";
import { ParamRow } from "../inspector/ParamRow";
import { defaultsOf, isAtDefault } from "../inspector/param-utils";
import { useParamEditor } from "../inspector/use-param-editor";
import {
  ColorManagementSection,
  CurvesSegment,
  HslSegment,
  LutControls,
  WheelsSegment,
} from "./color-sections";

/** Clip, auf den das Grading wirkt: erster gewählter Video- bzw. Anpassungsclip. */
function useGradeTarget(): Clip | null {
  const seq = useEditor(selectRootSequence);
  const selected = useUi((s) => s.selectedClips);
  const ids = new Set(selected);
  return seq.tracks.flatMap((t) => t.clips).find((c) => ids.has(c.id) && canHoldGrade(c)) ?? null;
}

const WB = ["temperature", "tint"];
const LEVELS = ["blackPoint", "whitePoint"];
const TONE = ["exposure", "contrast", "highlights", "shadows", "whites", "blacks", "brightness"];
const BASIC = [...WB, ...LEVELS, ...TONE, "saturation"];
const CREATIVE = ["fade", "sharpen", "clarity", "grain"];
const VIGNETTE = ["vignette"];

/**
 * Grading-Panel des Farb-Workspace: Grade-Ebenen des gewählten Clips (Liste, an/aus, Reihenfolge,
 * Deckkraft) und die Abschnitte der gewählten Ebene. Jede Zieh-Geste ist ein Undo-Schritt; alle
 * Regler sind keyframefähig. Darunter die Farb-Effekte, die noch eigene Effekte sind.
 */
export function GradingPanel() {
  const { t } = useTranslation();
  const clip = useGradeTarget();
  if (!clip) {
    return (
      <div className="grading">
        <EmptyState icon={Palette} title={t("grade.noClip")} />
      </div>
    );
  }
  return <ClipGrading key={clip.id} clip={clip} />;
}

function ClipGrading({ clip }: { clip: Clip }) {
  const layers = gradeLayers(clip);
  const selectedId = useUi((s) => s.gradeLayer);
  const layer = layers.find((e) => e.id === selectedId) ?? layers[0];
  const adjustment = isAdjustmentClip(clip);
  return (
    <div className="grading">
      <LayerStrip clip={clip} layers={layers} active={layer} />
      <div className="grading__body">
        <LayerSection clip={clip} layer={layer} />
        <BasicSection clip={clip} layer={layer} probe={!adjustment} />
        <CreativeSection clip={clip} layer={layer} />
        <VignetteSection clip={clip} layer={layer} />
        {!adjustment && <ColorManagementSection clip={clip} />}
        <CurvesSegment clip={clip} />
        <WheelsSegment clip={clip} />
        <HslSegment clip={clip} />
        <MaskSegment clip={clip} target="color" />
        <LutControls clip={clip} />
      </div>
    </div>
  );
}

function layerLabel(
  t: (k: string, o?: Record<string, unknown>) => string,
  e: EffectInstance,
  i: number,
) {
  const name = e.params.name?.value;
  return typeof name === "string" && name.trim() !== "" ? name : t("grade.layer", { n: i + 1 });
}

/** Ebenen als Chips: Klick wählt, Doppelklick benennt um, „…“ = Menü, „+“ = neue Ebene. */
function LayerStrip({
  clip,
  layers,
  active,
}: {
  clip: Clip;
  layers: EffectInstance[];
  active: EffectInstance | undefined;
}) {
  const { t } = useTranslation();
  const [renaming, setRenaming] = useState<string | null>(null);
  const dispatch = useEditor((s) => s.dispatch);
  const sequenceId = useEditor((s) => s.project.rootSequenceId);
  const toggle = useCommand("color.toggleLayer");
  const reset = useCommand("color.resetLayer");
  const remove = useCommand("color.removeLayer");
  const editor = useParamEditor(clip, gradeRefOf(active), null);
  // Ohne Ebene zeigt der Streifen die erste „gedachte“ Ebene (entsteht mit der ersten Änderung).
  const shown = layers.length > 0 ? layers : [undefined];
  return (
    <div className="grading__layers" role="tablist" aria-label={t("grade.layers")}>
      {shown.map((e, i) => {
        const selected = e === active;
        const label = e ? layerLabel(t, e, i) : t("grade.layer", { n: 1 });
        if (e && renaming === e.id) {
          return (
            <input
              key={e.id}
              className="grading__rename"
              defaultValue={label}
              aria-label={t("grade.rename")}
              autoFocus
              onBlur={(ev) => {
                editor.set({ name: ev.currentTarget.value.trim() });
                setRenaming(null);
              }}
              onKeyDown={(ev) => {
                if (ev.key === "Enter") ev.currentTarget.blur();
                if (ev.key === "Escape") setRenaming(null);
                ev.stopPropagation();
              }}
            />
          );
        }
        return (
          <button
            key={e?.id ?? "first"}
            type="button"
            role="tab"
            aria-selected={selected}
            className={[
              "grading__layer",
              selected ? "is-selected" : "",
              e && !e.enabled ? "is-off" : "",
            ]
              .join(" ")
              .replace(/\s+/g, " ")
              .trim()}
            onClick={() => useUi.getState().setGradeLayer(e?.id ?? null)}
            onDoubleClick={() => e && setRenaming(e.id)}
          >
            {label}
            {e && editedParams(e).length > 0 && <span className="section__edited" aria-hidden />}
          </button>
        );
      })}
      <CommandButton id="color.addLayer" icon={Plus} size="sm" />
      <IconButton
        icon={MoreHorizontal}
        size="sm"
        label={t("grade.layers")}
        disabled={!active}
        onClick={(ev) => {
          if (!active) return;
          const i = layers.indexOf(active);
          openMenuAt(ev.currentTarget, [
            { kind: "item", label: t("grade.rename"), onSelect: () => setRenaming(active.id) },
            {
              kind: "item",
              label: t("grade.moveUp"),
              disabled: i <= 0,
              onSelect: () => dispatch(moveGradeLayer(sequenceId, clip.id, active.id, -1)),
            },
            {
              kind: "item",
              label: t("grade.moveDown"),
              disabled: i < 0 || i >= layers.length - 1,
              onSelect: () => dispatch(moveGradeLayer(sequenceId, clip.id, active.id, 1)),
            },
            { kind: "separator" },
            {
              kind: "item",
              label: toggle.label,
              checked: toggle.checked,
              onSelect: toggle.run,
            },
            { kind: "item", label: reset.label, disabled: !reset.enabled, onSelect: reset.run },
            { kind: "item", label: remove.label, disabled: !remove.enabled, onSelect: remove.run },
          ]);
        }}
      />
    </div>
  );
}

/** Gemeinsame Teile eines Abschnitts der Grade-Ebene. */
function useLayerEditor(clip: Clip, layer: EffectInstance | undefined) {
  const at = useClipTime(clip);
  const ref = gradeRefOf(layer);
  const editor = useParamEditor(clip, ref, at);
  const core = useCore();
  const value = (name: string): ParamValue =>
    evaluateParam(core, layer?.params[name], paramSpec("core.grade", name).default, at);
  return { at, ref, editor, value };
}

function GradeRows({
  clip,
  layer,
  names,
}: {
  clip: Clip;
  layer: EffectInstance | undefined;
  names: string[];
}) {
  const { t } = useTranslation();
  const { at, ref, editor } = useLayerEditor(clip, layer);
  return (
    <>
      {names.map((name) => (
        <ParamRow
          key={name}
          effectId={ref}
          name={name}
          effect={layer}
          at={at}
          markEdited
          hint={t("grade.sliderHint")}
          onChange={(v, g) => editor.set({ [name]: v }, g)}
          onEnd={editor.end}
          trailing={<KeyframeControl clip={clip} effectId={ref} names={[name]} at={at} />}
        />
      ))}
    </>
  );
}

/**
 * Abschnitt der Ebene: Häkchen = Schalter-Parameter (`toggle`), Zurücksetzen, Keyframe-Raute für
 * alle Werte, Markierung „bearbeitet“, Auf/Zu gemerkt.
 */
function GradeSection({
  id,
  title,
  clip,
  layer,
  names,
  toggle,
  actions,
  children,
}: {
  id: string;
  title: string;
  clip: Clip;
  layer: EffectInstance | undefined;
  names: string[];
  toggle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { at, ref, editor, value } = useLayerEditor(clip, layer);
  const atDefault = isAtDefault("core.grade", layer, names);
  const animated = names.some((n) => (layer?.params[n]?.keyframes?.length ?? 0) > 0);
  return (
    <Section
      title={title}
      persistKey={`grade.${id}`}
      edited={!atDefault || animated}
      editedLabel={t("grade.edited")}
      {...(toggle
        ? {
            enabled: value(toggle) !== false,
            onEnabledChange: (on: boolean) => editor.set({ [toggle]: on }),
          }
        : {})}
      actions={
        <>
          {actions}
          <ResetButton
            isDefault={atDefault}
            onReset={() => editor.set(defaultsOf("core.grade", names))}
          />
          <KeyframeControl clip={clip} effectId={ref} names={names} at={at} />
        </>
      }
    >
      {children}
    </Section>
  );
}

function LayerSection({ clip, layer }: { clip: Clip; layer: EffectInstance | undefined }) {
  const { t } = useTranslation();
  return (
    <GradeSection id="layer" title={t("grade.mix")} clip={clip} layer={layer} names={["mix"]}>
      <GradeRows clip={clip} layer={layer} names={["mix"]} />
    </GradeSection>
  );
}

function BasicSection({
  clip,
  layer,
  probe,
}: {
  clip: Clip;
  layer: EffectInstance | undefined;
  probe: boolean;
}) {
  const { t } = useTranslation();
  const { editor, value } = useLayerEditor(clip, layer);
  const legacy = value("process") === "v1";
  const title = t("grade.basic");
  const levelsEdited = !isAtDefault("core.grade", layer, LEVELS);
  return (
    <GradeSection
      id="basic"
      title={title}
      clip={clip}
      layer={layer}
      names={BASIC}
      toggle="basicOn"
      actions={probe ? <CommandTextButton id="color.auto" label="Auto" /> : undefined}
    >
      {legacy && (
        <div className="grading__notice">
          <span>{t("grade.legacy")}</span>
          <InfoTip text={t("grade.legacyInfo")} />
          <CommandTextButton id="color.upgradeProcess" />
        </div>
      )}
      <div className="grading__group">
        <span>{t("grade.whiteBalance")}</span>
        {probe ? (
          <CommandButton id="color.pipetteWhiteBalance" size="sm" />
        ) : (
          <InfoTip text={t("grade.probeOnlyMedia")} />
        )}
      </div>
      <GradeRows clip={clip} layer={layer} names={WB} />
      {!legacy && (
        <div className="grading__group">
          <span>{t("grade.levels")}</span>
          {probe && (
            <>
              <CommandButton id="color.pipetteBlackPoint" size="sm" />
              <CommandButton id="color.pipetteWhitePoint" size="sm" />
              <InfoTip text={t("grade.pipetteAverage", { n: 5 })} />
            </>
          )}
          <span className="grading__swatches" aria-hidden>
            <Swatch value={value("blackPoint")} />
            <Swatch value={value("whitePoint")} />
          </span>
          <ResetButton
            isDefault={!levelsEdited}
            onReset={() => editor.set(defaultsOf("core.grade", LEVELS))}
          />
        </div>
      )}
      <div className="grading__group">
        <span>{t("grade.tone")}</span>
        <InfoTip text={t("grade.toneInfo")} />
      </div>
      <GradeRows clip={clip} layer={layer} names={TONE} />
      <GradeRows clip={clip} layer={layer} names={["saturation"]} />
    </GradeSection>
  );
}

/** Kleines Farbfeld (linearer Wert, angezeigt als Rec.709-Wert). */
function Swatch({ value }: { value: ParamValue }) {
  const c = Array.isArray(value) && typeof value[0] === "number" ? (value as number[]) : [0, 0, 0];
  const coded = (l: number) =>
    Math.round(255 * Math.min(1, Math.max(0, l < 0.018 ? l * 4.5 : 1.099 * l ** 0.45 - 0.099)));
  const css = `rgb(${coded(c[0])} ${coded(c[1])} ${coded(c[2])})`; // tokens-ok: Messwert, keine Gestaltung
  return <span className="grading__swatch" style={{ background: css }} />;
}

function CreativeSection({ clip, layer }: { clip: Clip; layer: EffectInstance | undefined }) {
  const { t } = useTranslation();
  return (
    <GradeSection
      id="creative"
      title={t("grade.creativeInterim")}
      clip={clip}
      layer={layer}
      names={CREATIVE}
      toggle="creativeOn"
    >
      <GradeRows clip={clip} layer={layer} names={CREATIVE} />
    </GradeSection>
  );
}

function VignetteSection({ clip, layer }: { clip: Clip; layer: EffectInstance | undefined }) {
  const { t } = useTranslation();
  return (
    <GradeSection
      id="vignette"
      title={t("grade.vignette")}
      clip={clip}
      layer={layer}
      names={VIGNETTE}
      toggle="vignetteOn"
    >
      <GradeRows clip={clip} layer={layer} names={VIGNETTE} />
    </GradeSection>
  );
}
