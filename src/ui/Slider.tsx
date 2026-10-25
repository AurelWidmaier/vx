import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import {
  clampValue,
  dragFactor,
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
  /** Wert weicht vom Standard ab: Griff und Füllung in der Akzentfarbe (Farb-Workspace). */
  edited?: boolean;
  ariaLabel: string;
  /** Lesbarer Wert für Screenreader („1,5 dB“). */
  valueText?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Schieberegler: dünne Spur, runder Griff. Doppelklick = Zurücksetzen; Pfeiltasten = Schritt,
 * Umschalt = fein, Strg = grob, Bild↑/↓ = 10 Schritte, Pos1/Ende = Grenzen. Ziehen: Klick setzt den
 * Wert, danach relativ – Umschalt fein, Alt schnell, Strg rastet auf 10 Schritte.
 */
export function Slider({
  value,
  spec,
  defaultValue,
  detents = [],
  origin,
  gradient,
  edited,
  ariaLabel,
  valueText,
  disabled,
  className,
  onChange,
  onChangeEnd,
}: SliderProps) {
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  // Bezugspunkt des relativen Ziehens; wechselt der Faktor (Umschalt/Alt), beginnt ein neuer.
  const anchor = useRef<{ x: number; pos: number; factor: number } | null>(null);

  const snap = (raw: number, coarse: boolean) =>
    coarse
      ? snapToStep(raw, { ...spec, step: spec.step * 10 })
      : snapToStep(snapToDetents(raw, spec, detents), spec);

  const fromPointer = (e: {
    clientX: number;
    shiftKey: boolean;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
  }) => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return value;
    const factor = dragFactor(e);
    const a = anchor.current;
    if (!a || a.factor !== factor) {
      const pos = a
        ? a.pos + ((e.clientX - a.x) / rect.width) * a.factor
        : (e.clientX - rect.left) / rect.width;
      anchor.current = { x: e.clientX, pos: Math.min(1, Math.max(0, pos)), factor };
    }
    const now = anchor.current;
    if (!now) return value;
    const pos = now.pos + ((e.clientX - now.x) / rect.width) * factor;
    return snap(positionToValue(pos, spec), e.ctrlKey || e.metaKey);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    dragging.current = true;
    anchor.current = null;
    onChange(fromPointer(e));
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) onChange(fromPointer(e));
  };
  const endDrag = () => {
    if (!dragging.current) return;
    dragging.current = false;
    anchor.current = null;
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
      className={[
        "slider",
        disabled ? "is-disabled" : "",
        edited ? "is-edited" : "",
        className ?? "",
      ]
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
