import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { chromaFromPuck, puckFromChroma } from "../../editor/wheels";
import { NumberField } from "../../ui/NumberField";
import { ResetButton } from "../../ui/ResetButton";
import type { NumberSpec } from "../../ui/value";

/** Wert eines Rads: R, G, B (Farbverschiebung) und Helligkeit, je −1 … 1. */
export type WheelValue = [number, number, number, number];

const CHANNEL: NumberSpec = { min: -1, max: 1, step: 0.01 };

/**
 * Farbrad (Anpassen → Farbrad): Puck im Farbkreis = ausgewogene Farbverschiebung (Helligkeit bleibt),
 * Bogen rechts = Helligkeit, darunter R/G/B als Zahlen. Doppelklick auf den Kreis setzt die Farbe
 * zurück. Ein Ziehen ist eine Geste (`gesture`) = ein Undo-Schritt.
 */
export function ColorWheel({
  label,
  value,
  onChange,
  onEnd,
}: {
  label: string;
  value: WheelValue;
  onChange(value: WheelValue, gesture: string): void;
  onEnd(): void;
}) {
  const { t } = useTranslation();
  const disc = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [r, g, b, y] = value;
  const [px, py] = puckFromChroma(r, g, b);
  const isDefault = value.every((v) => v === 0);

  const puckAt = (e: React.PointerEvent) => {
    const rect = disc.current?.getBoundingClientRect();
    if (!rect) return;
    const radius = rect.width / 2;
    let dx = (e.clientX - rect.left - radius) / radius;
    let dy = (e.clientY - rect.top - radius) / radius;
    const len = Math.hypot(dx, dy);
    if (len > 1) [dx, dy] = [dx / len, dy / len];
    const [cr, cg, cb] = chromaFromPuck(dx, dy);
    onChange([cr, cg, cb, y], "chroma");
  };

  const lumaAt = (e: React.PointerEvent) => {
    const rect = bar.current?.getBoundingClientRect();
    if (!rect) return;
    const v = 1 - (2 * (e.clientY - rect.top)) / rect.height;
    onChange([r, g, b, Math.min(1, Math.max(-1, v))], "luma");
  };

  /** Ziehen beginnen: Zeiger festhalten (auch außerhalb des Kreises weiter verfolgen). */
  const begin = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return false;
    e.currentTarget.setPointerCapture(e.pointerId);
    return true;
  };
  const held = (e: React.PointerEvent<HTMLDivElement>) =>
    e.currentTarget.hasPointerCapture(e.pointerId);

  return (
    <div className="wheel">
      <div className="wheel__head">
        <span>{label}</span>
        <ResetButton isDefault={isDefault} onReset={() => onChange([0, 0, 0, 0], "reset")} />
      </div>
      <div className="wheel__body">
        <div
          ref={disc}
          className="wheel__disc"
          role="slider"
          aria-label={t("inspector.wheelColor", { name: label })}
          aria-valuetext={`R ${r.toFixed(2)} G ${g.toFixed(2)} B ${b.toFixed(2)}`}
          tabIndex={0}
          onPointerDown={(e) => {
            if (begin(e)) puckAt(e);
          }}
          onPointerMove={(e) => {
            if (held(e)) puckAt(e);
          }}
          onPointerUp={onEnd}
          onDoubleClick={() => {
            onChange([0, 0, 0, y], "reset");
            onEnd();
          }}
        >
          <span
            className="wheel__puck"
            style={{ left: `${50 + px * 50}%`, top: `${50 + py * 50}%` }}
          />
        </div>
        <div
          ref={bar}
          className="wheel__luma"
          role="slider"
          aria-label={t("inspector.wheelLuma", { name: label })}
          aria-valuemin={-1}
          aria-valuemax={1}
          aria-valuenow={y}
          tabIndex={0}
          onPointerDown={(e) => {
            if (begin(e)) lumaAt(e);
          }}
          onPointerMove={(e) => {
            if (held(e)) lumaAt(e);
          }}
          onPointerUp={onEnd}
          onDoubleClick={() => {
            onChange([r, g, b, 0], "reset");
            onEnd();
          }}
        >
          <span className="wheel__luma-knob" style={{ top: `${50 - y * 50}%` }} />
        </div>
      </div>
      <div className="wheel__fields">
        {(["r", "g", "b"] as const).map((ch, i) => (
          <label key={ch} className={`wheel__field wheel__field--${ch}`}>
            <NumberField
              value={value[i]}
              spec={CHANNEL}
              size={3}
              ariaLabel={`${label} ${ch.toUpperCase()}`}
              onChange={(v) => {
                const next = [...value] as WheelValue;
                next[i] = v;
                onChange(next, ch);
              }}
              onChangeEnd={onEnd}
            />
          </label>
        ))}
      </div>
    </div>
  );
}
