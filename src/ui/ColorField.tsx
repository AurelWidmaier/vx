/** Farbe (RGBA 0..1, Alpha bleibt) ↔ #rrggbb. */
const toHex = (c: readonly number[]) =>
  "#" +
  c
    .slice(0, 3)
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");

const fromHex = (hex: string, alpha: number): [number, number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, alpha];
};

/**
 * Farbfeld: Fläche in der Farbe, Klick öffnet den Farbwähler. Ziehen im Wähler = eine Geste
 * (`onChange` laufend, `onChangeEnd` beim Schließen).
 */
export function ColorField({
  value,
  onChange,
  onChangeEnd,
  ariaLabel,
  disabled,
}: {
  value: readonly number[];
  onChange(value: [number, number, number, number]): void;
  onChangeEnd?(): void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  const hex = toHex(value);
  return (
    <label className="color-field" style={{ "--swatch": hex } as React.CSSProperties}>
      <input
        type="color"
        value={hex}
        aria-label={ariaLabel}
        disabled={disabled}
        onInput={(e) => onChange(fromHex(e.currentTarget.value, value[3] ?? 1))}
        onChange={() => onChangeEnd?.()}
      />
      <span className="color-field__hex">{hex.toUpperCase()}</span>
    </label>
  );
}
