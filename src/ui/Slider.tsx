import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import {
  clampValue,
  modifierFactor,
  positionToValue,
  snapToDetents,
  snapToStep,
  valueToPosition,
  type NumberSpec,
} from "./value";

export interface ValueGestureProps {
  /** Laufend während einer Geste (Ziehen, Tasten). */
  onChange(value: number): void;
  /** Ende einer Geste: hier endet ein Undo-Schritt (`endGesture`). */
  onChangeEnd?(): void;
}

interface SliderProps extends ValueGestureProps {
  value: number;
  spec: NumberSpec;
  /** Doppelklick setzt auf diesen Wert zurück. */
  defaultValue?: number;
  /** Rastpunkte (Werte), sichtbar als Striche; der Griff rastet in ihrer Nähe ein. */
  detents?: readonly number[];
  /** Füllung ab diesem Wert (z. B. 0 bei −100…100); ohne = ab Minimum. */
  origin?: number;
  /** CSS-Hintergrund der Spur (Farbverlauf für Temperatur, Farbton …); ersetzt die Füllung. */
  gradient?: string;
  ariaLabel: string;
  /** Lesbarer Wert für Screenreader („1,5 dB“). */
  valueText?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Schieberegler: dünne Spur, runder Griff. Doppelklick = Zurücksetzen; Pfeiltasten = Schritt,
 * Umschalt = fein, Strg = grob, Bild↑/↓ = 10 Schritte, Pos1/Ende = Grenzen.
 */
export function Slider({
  value,
  spec,
  defaultValue,
  detents = [],
  origin,
  gradient,
  ariaLabel,
  valueText,
  disabled,
  className,
  onChange,
  onChangeEnd,
}: SliderProps) {
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const fromPointer = (clientX: number) => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return value;
    const raw = positionToValue((clientX - rect.left) / rect.width, spec);
    return snapToStep(snapToDetents(raw, spec, detents), spec);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    dragging.current = true;
    onChange(fromPointer(e.clientX));
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) onChange(fromPointer(e.clientX));
  };
  const endDrag = () => {
    if (!dragging.current) return;
    dragging.current = false;
    onChangeEnd?.();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const factor = modifierFactor(e);
    const step = spec.step * factor;
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = value + step;
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = value - step;
    else if (e.key === "PageUp") next = value + spec.step * 10;
    else if (e.key === "PageDown") next = value - spec.step * 10;
    else if (e.key === "Home") next = spec.min;
    else if (e.key === "End") next = spec.max;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation(); // Pfeile sollen nicht zusätzlich den Abspielkopf bewegen
    onChange(clampValue(next, spec));
  };

  const pos = valueToPosition(value, spec);
  const originPos = valueToPosition(origin ?? spec.min, spec);
  const fillLeft = Math.min(pos, originPos);
  const fillWidth = Math.abs(pos - originPos);

  return (
    <div
      ref={track}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-valuemin={spec.min}
      aria-valuemax={spec.max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      aria-disabled={disabled}
      className={["slider", disabled ? "is-disabled" : "", className ?? ""]
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      onKeyUp={() => onChangeEnd?.()}
      onDoubleClick={() => {
        if (disabled || defaultValue === undefined) return;
        onChange(defaultValue);
        onChangeEnd?.();
      }}
    >
      <div className="slider__rail" style={gradient ? { background: gradient } : undefined}>
        {!gradient && (
          <div
            className="slider__fill"
            style={{ left: `${fillLeft * 100}%`, width: `${fillWidth * 100}%` }}
          />
        )}
      </div>
      {detents.map((d) => (
        <span
          key={d}
          className="slider__detent"
          style={{ left: `${valueToPosition(d, spec) * 100}%` }}
        />
      ))}
      <span className="slider__thumb" style={{ left: `${pos * 100}%` }} />
    </div>
  );
}
