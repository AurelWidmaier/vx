import type { EffectInstance, ParamSpec, ParamValue } from "@vx/shared-types";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { isAnimated } from "../../editor/commands/params";
import { paramSpec } from "../../engine/effects";
import { evaluateParam } from "../../engine/params";
import { useCore } from "../../engine/useCore";
import { paramLabel } from "./param-utils";
import { ColorField } from "../../ui/ColorField";
import { Dial } from "../../ui/Dial";
import { NumberField } from "../../ui/NumberField";
import { PropertyRow } from "../../ui/PropertyRow";
import { Slider } from "../../ui/Slider";
import { Switch } from "../../ui/Switch";
import { Tooltip } from "../../ui/Tooltip";
import type { NumberSpec } from "../../ui/value";

/** Grenzen/Schritt für die Anzeige (Modellwert × `displayScale`). */
function displaySpec(spec: ParamSpec): { k: number; ui: NumberSpec } {
  const k = spec.displayScale ?? 1;
  return {
    k,
    ui: {
      min: (spec.min ?? -1e9) * k,
      max: (spec.max ?? 1e9) * k,
      step: (spec.step ?? 0.01) * k,
    },
  };
}

const asNumber = (v: ParamValue | undefined, fallback: number) =>
  typeof v === "number" ? v : fallback;
const asVec2 = (v: ParamValue | undefined): [number, number] =>
  Array.isArray(v) && v.length === 2 && typeof v[0] === "number" && typeof v[1] === "number"
    ? [v[0], v[1]]
    : [0, 0];

/**
 * Eine Zeile im Inspector für einen Effekt-Parameter – gebaut aus dem Manifest (Steuerelement,
 * Grenzen, Einheit, Beschriftung). Ein Ziehen/Tippen ist eine Geste (= ein Undo-Schritt).
 * Zeigt den Wert am Abspielkopf; bei animierten Parametern setzt eine Änderung dort einen Keyframe.
 */
export function ParamRow({
  effectId,
  name,
  effect,
  onChange,
  onEnd,
  trailing,
  at,
  label: labelOverride,
  gradient,
  spec: specOverride,
  markEdited,
  hint,
}: {
  effectId: string;
  name: string;
  effect: EffectInstance | undefined;
  /** Clip-Inhaltszeit des Abspielkopfs (`null` = außerhalb des Clips). */
  at: number | null;
  /** Abweichende Beschriftung (z. B. „Größe X“, solange nicht einheitlich skaliert wird). */
  label?: string;
  onChange(value: ParamValue, gesture: string): void;
  onEnd(): void;
  trailing?: ReactNode;
  /** Schieber-Verlauf (CSS), überschreibt `track` aus dem Manifest. */
  gradient?: string;
  /** Beschreibung ohne Manifest (Einstellungen eines Motion-Skripts). */
  spec?: ParamSpec;
  /** Farb-Workspace: Regler, deren Wert vom Standard abweicht, in der Akzentfarbe. */
  markEdited?: boolean;
  /** Tooltip am Regler (z. B. Bedienhinweise). */
  hint?: string;
}) {
  const { i18n } = useTranslation();
  const spec = specOverride ?? paramSpec(effectId, name);
  const label = labelOverride ?? paramLabel(spec, i18n.language);
  const { k, ui } = displaySpec(spec);
  const core = useCore();
  const value = evaluateParam(core, effect?.params[name], spec.default, at);
  // Animiert: Ändern setzt einen Keyframe am Kopf – geht nur, wenn er im Clip steht.
  const disabled = isAnimated(effect, name) && at === null;
  const set = (v: ParamValue) => onChange(v, name);

  if (spec.type === "bool") {
    return (
      <PropertyRow label={label} trailing={trailing} layout="split">
        <Switch
          checked={value === true}
          disabled={disabled}
          ariaLabel={label}
          onChange={(on) => {
            set(on);
            onEnd();
          }}
        />
      </PropertyRow>
    );
  }

  if (spec.type === "color") {
    const c = Array.isArray(value) && value.length >= 3 ? (value as number[]) : [1, 1, 1, 1];
    return (
      <PropertyRow label={label} trailing={trailing}>
        <ColorField
          value={c}
          ariaLabel={label}
          disabled={disabled}
          onChange={(v) => set(v)}
          onChangeEnd={onEnd}
        />
      </PropertyRow>
    );
  }

  if (spec.control === "vec2") {
    const [x, y] = asVec2(value);
    return (
      <PropertyRow label={label} trailing={trailing}>
        <NumberField
          value={x * k}
          spec={ui}
          prefix="X"
          size={4}
          unit={spec.unit}
          ariaLabel={`${label} X`}
          disabled={disabled}
          onChange={(v) => set([v / k, y])}
          onChangeEnd={onEnd}
        />
        <NumberField
          value={y * k}
          spec={ui}
          prefix="Y"
          size={4}
          unit={spec.unit}
          ariaLabel={`${label} Y`}
          disabled={disabled}
          onChange={(v) => set([x, v / k])}
          onChangeEnd={onEnd}
        />
      </PropertyRow>
    );
  }

  const n = asNumber(value, asNumber(spec.default, 0));
  const field = (
    <NumberField
      value={n * k}
      spec={ui}
      unit={spec.unit}
      ariaLabel={label}
      disabled={disabled}
      onChange={(v) => set(v / k)}
      onChangeEnd={onEnd}
    />
  );
  if (spec.control === "dial") {
    return (
      <PropertyRow label={label} trailing={trailing}>
        {field}
        <Dial
          value={n * k}
          ariaLabel={label}
          disabled={disabled}
          onChange={(v) => set(v / k)}
          onChangeEnd={onEnd}
        />
      </PropertyRow>
    );
  }
  if (spec.control === "slider") {
    const animated = isAnimated(effect, name);
    const edited = markEdited === true && (animated || n !== asNumber(spec.default, 0));
    const slider = (
      <Slider
        value={n * k}
        spec={ui}
        defaultValue={asNumber(spec.default, 0) * k}
        detents={spec.detents?.map((d) => d * k)}
        origin={spec.origin === undefined ? undefined : spec.origin * k}
        gradient={gradient ?? (spec.track ? `var(--track-${spec.track})` : undefined)}
        edited={edited}
        ariaLabel={label}
        disabled={disabled}
        onChange={(v) => set(v / k)}
        onChangeEnd={onEnd}
      />
    );
    return (
      <PropertyRow label={label} layout="stacked" trailing={trailing}>
        {hint ? (
          <Tooltip label={`${label} · ${hint}`}>
            <div className="property-row__hint">{slider}</div>
          </Tooltip>
        ) : (
          slider
        )}
        {field}
      </PropertyRow>
    );
  }
  return (
    <PropertyRow label={label} trailing={trailing}>
      {field}
    </PropertyRow>
  );
}
