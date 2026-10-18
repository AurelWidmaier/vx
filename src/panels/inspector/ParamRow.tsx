import type { EffectInstance, ParamSpec, ParamValue } from "@vx/shared-types";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { isAnimated } from "../../editor/commands/params";
import { paramSpec } from "../../engine/effects";
import { paramLabel } from "./param-utils";
import { Dial } from "../../ui/Dial";
import { NumberField } from "../../ui/NumberField";
import { PropertyRow } from "../../ui/PropertyRow";
import { Slider } from "../../ui/Slider";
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
  Array.isArray(v) && v.length === 2 ? [v[0], v[1]] : [0, 0];

/**
 * Eine Zeile im Inspector für einen Effekt-Parameter – gebaut aus dem Manifest (Steuerelement,
 * Grenzen, Einheit, Beschriftung). Ein Ziehen/Tippen ist eine Geste (= ein Undo-Schritt).
 * Animierte Parameter sind gesperrt, bis die Keyframe-Bearbeitung (M4.2) da ist.
 */
export function ParamRow({
  effectId,
  name,
  effect,
  onChange,
  onEnd,
  trailing,
}: {
  effectId: string;
  name: string;
  effect: EffectInstance | undefined;
  onChange(value: ParamValue, gesture: string): void;
  onEnd(): void;
  trailing?: ReactNode;
}) {
  const { i18n } = useTranslation();
  const spec = paramSpec(effectId, name);
  const label = paramLabel(spec, i18n.language);
  const { k, ui } = displaySpec(spec);
  const value = effect?.params[name]?.value ?? spec.default;
  const disabled = isAnimated(effect, name);
  const set = (v: ParamValue) => onChange(v, name);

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
    return (
      <PropertyRow label={label} layout="stacked" trailing={trailing}>
        <Slider
          value={n * k}
          spec={ui}
          defaultValue={asNumber(spec.default, 0) * k}
          detents={spec.detents?.map((d) => d * k)}
          origin={spec.origin === undefined ? undefined : spec.origin * k}
          ariaLabel={label}
          disabled={disabled}
          onChange={(v) => set(v / k)}
          onChangeEnd={onEnd}
        />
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
