import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { ValueGestureProps } from "./Slider";
import { angleDelta, modifierFactor, pointerAngle } from "./value";

interface DialProps extends ValueGestureProps {
  /** Winkel in Grad (beliebig groß; mehrere Umdrehungen bleiben erhalten). */
  value: number;
  defaultValue?: number;
  ariaLabel: string;
  disabled?: boolean;
}

/** Ruhiges Raster beim Drehen mit Umschalt. */
const SNAP_DEG = 15;

/**
 * Drehrad: Ziehen um den Mittelpunkt dreht (über 0° hinweg ohne Sprung), Umschalt rastet in
 * 15°-Schritten, Doppelklick = Zurücksetzen, Pfeiltasten = 1° (Umschalt 0,1°, Strg 10°).
 */
export function Dial({
  value,
  defaultValue = 0,
  ariaLabel,
  disabled,
  onChange,
  onChangeEnd,
}: DialProps) {
  const drag = useRef<{ angle: number; value: number; cx: number; cy: number } | null>(null);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    const r = e.currentTarget.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    drag.current = { angle: pointerAngle(cx, cy, e.clientX, e.clientY), value, cx, cy };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const angle = pointerAngle(d.cx, d.cy, e.clientX, e.clientY);
    // Schrittweise aufsummieren, damit mehrere Umdrehungen möglich sind.
    d.value += angleDelta(d.angle, angle);
    d.angle = angle;
    const next = e.shiftKey ? Math.round(d.value / SNAP_DEG) * SNAP_DEG : d.value;
    onChange(Math.round(next * 100) / 100);
  };
  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    onChangeEnd?.();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const step = modifierFactor(e);
    if (e.key === "ArrowRight" || e.key === "ArrowUp") onChange(value + step);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") onChange(value - step);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-valuenow={value}
      aria-valuetext={`${value}°`}
      aria-disabled={disabled}
      className={["dial", disabled ? "is-disabled" : ""].join(" ").trim()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
      onKeyUp={() => onChangeEnd?.()}
      onDoubleClick={() => {
        if (disabled) return;
        onChange(defaultValue);
        onChangeEnd?.();
      }}
    >
      <span className="dial__needle" style={{ transform: `rotate(${value}deg)` }} />
    </div>
  );
}
