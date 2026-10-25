import type { Clip, ParamValue } from "@vx/shared-types";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PipetteButton } from "../../app/commands/CommandButton";
import { useUi } from "../../app/ui-store";
import {
  CURVE_CHANNELS,
  curvePoints,
  setInputProfile,
  type CurveChannel,
} from "../../editor/color-actions";
import { HSL_ALL, HSL_RANGES, hslParams } from "../../editor/hsl";
import { useEditor } from "../../editor/store";
import { IDENTITY_CURVE, isIdentityCurve } from "../../editor/tone-curve";
import { paramSpec } from "../../engine/effects";
import { useLuts } from "../../engine/luts";
import { evaluateParam } from "../../engine/params";
import { useCore } from "../../engine/useCore";
import { Button } from "../../ui/Button";
import { InfoTip } from "../../ui/InfoTip";
import { PropertyRow } from "../../ui/PropertyRow";
import { ResetButton } from "../../ui/ResetButton";
import { Section } from "../../ui/Section";
import { Select } from "../../ui/Select";
import { Tabs } from "../../ui/Tabs";
import { useClipTime } from "../inspector/clip-time";
import { ColorWheel, type WheelValue } from "../inspector/ColorWheel";
import { CommandSwitch } from "../inspector/CommandSwitch";
import { KeyframeControl } from "../inspector/KeyframeControl";
import { ParamRow } from "../inspector/ParamRow";
import { defaultsOf, isAtDefault, paramLabel } from "../inspector/param-utils";
import { ToneCurveEditor } from "../inspector/ToneCurveEditor";
import { effectOf, paramLabelOf, useParamEditor } from "../inspector/use-param-editor";

/*
 * Farb-Abschnitte, die noch eigene Effekte sind (Eingangsfarbraum, HSL-Bänder, Kurven, Farbräder,
 * LUT). Bis sie in ihren Phasen in die Grade-Ebene wandern (docs/PLAN-farbe.md), zeigt sie das
 * Grading-Panel des Farb-Workspace unter der Grundkorrektur.
 */

/**
 * Anpassen → HSL (Effekt `core.hsl`): Farbpunkte wählen den Bereich (auch per Pipette im Player),
 * darunter Farbton/Sättigung/Helligkeit dieses Bereichs mit passenden Verläufen. Die Checkbox im
 * Kopf schaltet den ganzen Effekt; Zurücksetzen und Keyframes gelten für alle Bereiche.
 */
export function HslSegment({ clip }: { clip: Clip }) {
  const { t } = useTranslation();
  const fx = effectOf(clip, "core.hsl");
  const at = useClipTime(clip);
  const hsl = useParamEditor(clip, "core.hsl", at);
  const index = useUi((s) => s.hslRange);
  const range = HSL_RANGES[index];
  const color = (key: string) => `var(--hsl-${key})`;
  const prev = HSL_RANGES[(index + HSL_RANGES.length - 1) % HSL_RANGES.length].key;
  const next = HSL_RANGES[(index + 1) % HSL_RANGES.length].key;
  const rows = [
    {
      label: t("inspector.hslHue"),
      gradient: `linear-gradient(90deg, ${color(prev)}, ${color(range.key)} 50%, ${color(next)})`,
    },
    {
      label: t("inspector.hslSat"),
      gradient: `linear-gradient(90deg, var(--hsl-gray), ${color(range.key)})`,
    },
    {
      label: t("inspector.hslLight"),
      gradient: `linear-gradient(90deg, var(--hsl-black), ${color(range.key)} 50%, var(--hsl-white))`,
    },
  ];
  return (
    <Section
      title={t("inspector.hslTitle")}
      enabled={fx?.enabled ?? true}
      onEnabledChange={hsl.setEnabled}
      actions={
        <>
          <ResetButton
            isDefault={isAtDefault("core.hsl", fx, HSL_ALL)}
            onReset={() => hsl.set(defaultsOf("core.hsl", HSL_ALL))}
          />
          <KeyframeControl clip={clip} effectId="core.hsl" names={HSL_ALL} at={at} />
        </>
      }
    >
      <div className="hsl-ranges" role="radiogroup" aria-label={t("inspector.hslTitle")}>
        <PipetteButton target="hsl" />
        {HSL_RANGES.map((r, i) => (
          <button
            key={r.key}
            type="button"
            role="radio"
            aria-checked={i === index}
            aria-label={t(`inspector.hslRanges.${r.key}`)}
            title={t(`inspector.hslRanges.${r.key}`)}
            className={["hsl-dot", i === index ? "is-selected" : ""].join(" ").trim()}
            style={{ "--dot": color(r.key) } as React.CSSProperties}
            onClick={() => useUi.getState().setHslRange(i)}
          />
        ))}
      </div>
      {hslParams(range.key).map((name, k) => (
        <ParamRow
          key={name}
          effectId="core.hsl"
          name={name}
          label={rows[k].label}
          gradient={rows[k].gradient}
          effect={fx}
          at={at}
          onChange={(v, g) => hsl.set({ [name]: v }, g)}
          onEnd={hsl.end}
          trailing={<KeyframeControl clip={clip} effectId="core.hsl" names={[name]} at={at} />}
        />
      ))}
    </Section>
  );
}

const CURVE_COLORS: Record<CurveChannel, string> = {
  luma: "var(--curve-luma)",
  red: "var(--hsl-red)",
  green: "var(--hsl-green)",
  blue: "var(--hsl-blue)",
};

/**
 * Anpassen → Kurven (Effekt `core.curves`): „Alle“ schaltet den Effekt; je Kurve (Leuchtkraft, R, G,
 * B) eine Zeile mit Pipette und Zurücksetzen, die gewählte ist als Editor aufgeklappt.
 */
export function CurvesSegment({ clip }: { clip: Clip }) {
  const { t, i18n } = useTranslation();
  const fx = effectOf(clip, "core.curves");
  const at = useClipTime(clip);
  const curves = useParamEditor(clip, "core.curves", at);
  const [open, setOpen] = useState<CurveChannel>("luma");
  const label = (ch: CurveChannel) => paramLabel(paramSpec("core.curves", ch), i18n.language);
  return (
    <Section
      title={t("inspector.curvesAll")}
      enabled={fx?.enabled ?? true}
      onEnabledChange={curves.setEnabled}
      actions={
        <ResetButton
          isDefault={CURVE_CHANNELS.every((ch) => isIdentityCurve(curvePoints(clip, ch)))}
          onReset={() =>
            curves.set(Object.fromEntries(CURVE_CHANNELS.map((ch) => [ch, IDENTITY_CURVE])))
          }
        />
      }
    >
      {CURVE_CHANNELS.map((ch) => (
        <div key={ch} className="curve-block">
          <div className="curve-row">
            <button
              type="button"
              className={["curve-row__pick", open === ch ? "is-open" : ""].join(" ").trim()}
              aria-expanded={open === ch}
              style={{ "--dot": CURVE_COLORS[ch] } as React.CSSProperties}
              onClick={() => setOpen(ch)}
            >
              <span className="curve-row__dot" />
              {label(ch)}
            </button>
            <PipetteButton target={`curve-${ch}`} />
            <ResetButton
              isDefault={isIdentityCurve(curvePoints(clip, ch))}
              onReset={() => curves.set({ [ch]: IDENTITY_CURVE })}
            />
          </div>
          {open === ch && (
            <ToneCurveEditor
              points={curvePoints(clip, ch)}
              color={CURVE_COLORS[ch]}
              label={label(ch)}
              onChange={(points, gesture) => curves.set({ [ch]: points }, gesture)}
              onEnd={curves.end}
            />
          )}
        </div>
      ))}
    </Section>
  );
}

const WHEELS = ["shadows", "midtones", "highlights", "offset"] as const;
const WHEELS_ALL = ["intensity", ...WHEELS];

/**
 * Anpassen → Farbrad (Effekt `core.wheels`): Intensität und vier Räder (Schatten = Lift, Mitten =
 * Gamma, Lichter = Gain, Offset). Werte am Kopf ausgewertet – animierte Räder bekommen beim Ändern
 * einen Keyframe wie alle Parameter.
 */
export function WheelsSegment({ clip }: { clip: Clip }) {
  const { i18n } = useTranslation();
  const fx = effectOf(clip, "core.wheels");
  const at = useClipTime(clip);
  const wheels = useParamEditor(clip, "core.wheels", at);
  const managed = useEditor((st) => st.project.colorManagement);
  const logMode = managed && fx?.params.mode?.value === "log";
  const core = useCore();
  const valueOf = (name: string): WheelValue => {
    const v = evaluateParam(core, fx?.params[name], paramSpec("core.wheels", name).default, at);
    return Array.isArray(v) && v.length === 4 && typeof v[0] === "number"
      ? (v as WheelValue)
      : [0, 0, 0, 0];
  };
  return (
    <Section
      title={paramLabelOf("core.wheels", i18n.language)}
      enabled={fx?.enabled ?? true}
      onEnabledChange={wheels.setEnabled}
      actions={
        <>
          <ResetButton
            isDefault={isAtDefault("core.wheels", fx, WHEELS_ALL)}
            onReset={() => wheels.set(defaultsOf("core.wheels", WHEELS_ALL))}
          />
          <KeyframeControl clip={clip} effectId="core.wheels" names={WHEELS_ALL} at={at} />
        </>
      }
    >
      <ParamRow
        effectId="core.wheels"
        name="intensity"
        effect={fx}
        at={at}
        onChange={(v, g) => wheels.set({ intensity: v }, g)}
        onEnd={wheels.end}
        trailing={
          <KeyframeControl clip={clip} effectId="core.wheels" names={["intensity"]} at={at} />
        }
      />
      {managed && (
        <Tabs
          className="inspector__segment"
          ariaLabel={paramLabel(paramSpec("core.wheels", "mode"), i18n.language)}
          value={logMode ? "log" : ("primary" as string)}
          onChange={(v) => wheels.set({ mode: v })}
          items={(paramSpec("core.wheels", "mode").options ?? []).map((o) => ({
            value: o.value,
            label: i18n.language.startsWith("de") ? o.label.de : o.label.en,
          }))}
        />
      )}
      {logMode &&
        (["lowRange", "highRange"] as const).map((name) => (
          <ParamRow
            key={name}
            effectId="core.wheels"
            name={name}
            effect={fx}
            at={at}
            onChange={(v, g) => wheels.set({ [name]: v }, g)}
            onEnd={wheels.end}
            trailing={<KeyframeControl clip={clip} effectId="core.wheels" names={[name]} at={at} />}
          />
        ))}
      <div className="wheels-grid">
        {WHEELS.map((name) => (
          <ColorWheel
            key={name}
            label={paramLabel(paramSpec("core.wheels", name), i18n.language)}
            value={valueOf(name)}
            onChange={(v, gesture) => wheels.set({ [name]: v }, `${name}:${gesture}`)}
            onEnd={wheels.end}
          />
        ))}
      </div>
    </Section>
  );
}

/** Auswahl-Parameter (Manifest `options`) als Klappliste. */
function ChoiceRow({
  effectId,
  name,
  value,
  onChange,
}: {
  effectId: string;
  name: string;
  value: ParamValue | undefined;
  onChange(v: string): void;
}) {
  const { i18n } = useTranslation();
  const spec = paramSpec(effectId, name);
  const options = (spec.options ?? []).map((o) => ({
    value: o.value,
    label: i18n.language.startsWith("de") ? o.label.de : o.label.en,
  }));
  const current = typeof value === "string" ? value : String(spec.default);
  const label = paramLabel(spec, i18n.language);
  return (
    <PropertyRow label={label} layout="stacked">
      <Select value={current} options={options} ariaLabel={label} onChange={onChange} />
    </PropertyRow>
  );
}

/**
 * Farbmanagement (Profi, Schalter im Projekt): aus = nur ein Hinweis mit Schalter; an = Eingangsfarbraum
 * (`core.colorspace`) des Clips – Kameraprofil (gilt für alle gewählten Clips), Belichtung, Lichter.
 */
export function ColorManagementSection({ clip }: { clip: Clip }) {
  const { t } = useTranslation();
  const managed = useEditor((s) => s.project.colorManagement);
  const fx = effectOf(clip, "core.colorspace");
  const at = useClipTime(clip);
  const cs = useParamEditor(clip, "core.colorspace", at);
  if (!managed) {
    return (
      <div className="inspector__cm-row">
        <PropertyRow label={t("color.management")} layout="split">
          <InfoTip text={t("color.managementHint")} />
          <CommandSwitch id="color.toggleManagement" />
        </PropertyRow>
      </div>
    );
  }
  const names = ["profile", "exposure", "highlights"];
  return (
    <Section
      title={t("color.inputSpace")}
      enabled={fx?.enabled ?? true}
      onEnabledChange={cs.setEnabled}
      actions={
        <>
          <ResetButton
            isDefault={isAtDefault("core.colorspace", fx, names)}
            onReset={() => cs.set(defaultsOf("core.colorspace", names))}
          />
          <CommandSwitch id="color.toggleManagement" />
        </>
      }
    >
      <ChoiceRow
        effectId="core.colorspace"
        name="profile"
        value={fx?.params.profile?.value}
        onChange={setInputProfile}
      />
      <ParamRow
        effectId="core.colorspace"
        name="exposure"
        effect={fx}
        at={at}
        onChange={(v, g) => cs.set({ exposure: v }, g)}
        onEnd={cs.end}
        trailing={
          <KeyframeControl clip={clip} effectId="core.colorspace" names={["exposure"]} at={at} />
        }
      />
      <ChoiceRow
        effectId="core.colorspace"
        name="highlights"
        value={fx?.params.highlights?.value}
        onChange={(v) => cs.set({ highlights: v })}
      />
    </Section>
  );
}

/**
 * Angewendete LUT eines Clips (Effekt `core.lut`), gezeigt im Asset-Browser unter „LUTs“ – gewählt
 * wird die LUT nur dort: an/aus, Intensität, bei Farbmanagement „Anwenden als“, entfernen.
 */
export function LutControls({ clip }: { clip: Clip }) {
  const { t } = useTranslation();
  const fx = effectOf(clip, "core.lut");
  const at = useClipTime(clip);
  const lut = useParamEditor(clip, "core.lut", at);
  const managed = useEditor((st) => st.project.colorManagement);
  const library = useLuts((s) => s.library);
  const current = typeof fx?.params.lut?.value === "string" ? fx.params.lut.value : "";
  if (current === "") return null;
  const name = library.find((l) => l.id === current)?.name ?? t("inspector.lutMissing");
  return (
    <Section
      title={name}
      enabled={fx?.enabled ?? true}
      onEnabledChange={lut.setEnabled}
      actions={
        <Button variant="secondary" size="sm" onClick={() => lut.set({ lut: "" })}>
          {t("filters.removeFromClip")}
        </Button>
      }
    >
      <ParamRow
        effectId="core.lut"
        name="intensity"
        effect={fx}
        at={at}
        onChange={(v, g) => lut.set({ intensity: v }, g)}
        onEnd={lut.end}
        trailing={<KeyframeControl clip={clip} effectId="core.lut" names={["intensity"]} at={at} />}
      />
      {managed && (
        <ChoiceRow
          effectId="core.lut"
          name="stage"
          value={fx?.params.stage?.value}
          onChange={(v) => lut.set({ stage: v })}
        />
      )}
    </Section>
  );
}
