/**
 * HSL-Farbbereiche (wie `effects/core.hsl`): Reihenfolge = Parameter-Reihenfolge im Manifest,
 * Mitten in Grad wie im Shader. Pipette und Farbpunkte im Inspector nutzen dieselbe Liste.
 */
export const HSL_RANGES = [
  { key: "red", hue: 0 },
  { key: "orange", hue: 30 },
  { key: "yellow", hue: 60 },
  { key: "green", hue: 120 },
  { key: "cyan", hue: 180 },
  { key: "blue", hue: 225 },
  { key: "purple", hue: 270 },
  { key: "magenta", hue: 315 },
] as const;

export type HslRangeKey = (typeof HSL_RANGES)[number]["key"];

/** Parameternamen eines Bereichs: Farbton, Sättigung, Helligkeit. */
export const hslParams = (key: HslRangeKey) => [`${key}Hue`, `${key}Sat`, `${key}Light`] as const;

/** Alle 24 Parameter (Zurücksetzen, Keyframes des ganzen Abschnitts). */
export const HSL_ALL: string[] = HSL_RANGES.flatMap((r) => [...hslParams(r.key)]);

/** Farbton (Grad) und Sättigung (HSV, 0..1) einer Farbe mit Werten 0..255. */
export function hueSat(r: number, g: number, b: number): { hue: number; sat: number } {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const d = max - min;
  if (d < 1e-6) return { hue: 0, sat: 0 };
  let h = max === R ? (G - B) / d : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h = (((h * 60) % 360) + 360) % 360;
  return { hue: h, sat: max > 0 ? d / max : 0 };
}

/**
 * Pipette: Bereich, dessen Mitte dem Farbton am nächsten liegt. Nahezu graue Farben haben keinen
 * Bereich (`null`) – HSL wirkt dort ohnehin nicht.
 */
export function rangeOfColor(r: number, g: number, b: number): number | null {
  const { hue, sat } = hueSat(r, g, b);
  if (sat < 0.08) return null;
  let best = 0;
  let bestDist = Infinity;
  HSL_RANGES.forEach((range, i) => {
    const d = Math.min(Math.abs(hue - range.hue), 360 - Math.abs(hue - range.hue));
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return best;
}
