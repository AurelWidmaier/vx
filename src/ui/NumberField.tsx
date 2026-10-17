import { ChevronDown, ChevronUp } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from "react";
import { useTranslation } from "react-i18next";
import type { ValueGestureProps } from "./Slider";
import {
  clampValue,
  dragToValue,
  formatNumber,
  modifierFactor,
  parseNumber,
  precisionOf,
  type NumberSpec,
} from "./value";

interface NumberFieldProps extends ValueGestureProps {
  value: number;
  spec: NumberSpec;
  /** Einheit hinter der Zahl („%“, „dB“, „°“, „x“, „s“). */
  unit?: string;
  /** Kurzes Präfix im Feld („X“, „Y“) – zugleich Zieh-Griff. */
  prefix?: string;
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
  /** Breite in Zeichen (Standard 6). */
  size?: number;
}

/**
 * Zahlenfeld: tippen (Komma oder Punkt), Enter übernimmt, Esc verwirft; Pfeiltasten/Mausrad (mit
 * Fokus) ändern um einen Schritt (Umschalt fein, Strg grob); Pfeil-Knöpfe rechts; Ziehen am Präfix
 * ändert den Wert wie ein Drehregler.
 */
export function NumberField({
  value,
  spec,
  unit,
  prefix,
  ariaLabel,
  disabled,
  className,
  size = 6,
  onChange,
  onChangeEnd,
}: NumberFieldProps) {
  const { i18n } = useTranslation();
  const precision = precisionOf(spec);
  const shown = formatNumber(value, precision, i18n.language) + (unit ?? "");
  // Während des Tippens gilt der Entwurf; sonst immer der echte Wert.
  const [draft, setDraft] = useState<string | null>(null);
  const drag = useRef<{ x: number; start: number } | null>(null);

  const commit = () => {
    if (draft === null) return;
    const parsed = parseNumber(draft);
    setDraft(null);
    if (parsed !== null && parsed !== value) {
      onChange(clampValue(parsed, spec));
      onChangeEnd?.();
    }
  };

  const stepBy = (direction: 1 | -1, factor: number) => {
    onChange(clampValue(value + direction * spec.step * factor, spec));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      commit();
      e.currentTarget.select();
    } else if (e.key === "Escape") {
      setDraft(null);
      e.currentTarget.blur();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      setDraft(null);
      stepBy(e.key === "ArrowUp" ? 1 : -1, modifierFactor(e));
    } else return;
    e.stopPropagation();
  };

  const onWheel = (e: WheelEvent<HTMLInputElement>) => {
    // Nur mit Fokus: sonst würde das Scrollen durch ein Panel Werte verstellen.
    if (disabled || document.activeElement !== e.currentTarget) return;
    setDraft(null);
    stepBy(e.deltaY < 0 ? 1 : -1, modifierFactor(e));
  };

  const onPrefixDown = (e: PointerEvent<HTMLSpanElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, start: value };
  };
  const onPrefixMove = (e: PointerEvent<HTMLSpanElement>) => {
    const d = drag.current;
    if (d) onChange(dragToValue(d.start, e.clientX - d.x, spec, modifierFactor(e)));
  };
  const onPrefixUp = () => {
    if (!drag.current) return;
    drag.current = null;
    onChangeEnd?.();
  };

  return (
    <span
      className={["number-field", disabled ? "is-disabled" : "", className ?? ""]
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()}
    >
      {prefix && (
        <span
          className="number-field__prefix"
          aria-hidden
          onPointerDown={onPrefixDown}
          onPointerMove={onPrefixMove}
          onPointerUp={onPrefixUp}
          onPointerCancel={onPrefixUp}
        >
          {prefix}
        </span>
      )}
      <input
        className="number-field__input"
        inputMode="decimal"
        aria-label={ariaLabel}
        disabled={disabled}
        size={size}
        value={draft ?? shown}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={onKeyDown}
        onKeyUp={(e) => {
          if (e.key === "ArrowUp" || e.key === "ArrowDown") onChangeEnd?.();
        }}
        onWheel={onWheel}
      />
      <span className="number-field__steppers">
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          disabled={disabled}
          onClick={(e) => {
            stepBy(1, modifierFactor(e));
            onChangeEnd?.();
          }}
        >
          <ChevronUp size={10} strokeWidth={2.5} />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          disabled={disabled}
          onClick={(e) => {
            stepBy(-1, modifierFactor(e));
            onChangeEnd?.();
          }}
        >
          <ChevronDown size={10} strokeWidth={2.5} />
        </button>
      </span>
    </span>
  );
}
