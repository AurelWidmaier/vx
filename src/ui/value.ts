/**
 * Rechenlogik der Wert-Bausteine (Slider, Zahlenfeld, Drehrad) – ohne React, damit testbar.
 */

export interface NumberSpec {
  min: number;
  max: number;
  /** Raster für Pfeiltasten und Rundung. */
  step: number;
  /** Angezeigte Nachkommastellen (Standard: aus `step` abgeleitet). */
  precision?: number;
  /** Logarithmische Skala für den Slider (z. B. Geschwindigkeit 0,1×–100×); `min` muss > 0 sein. */
  scale?: "linear" | "log";
}

export function decimalsOf(step: number): number {
  const s = String(step);
  const i = s.indexOf(".");
  return i === -1 ? 0 : s.length - i - 1;
}

export function precisionOf(spec: NumberSpec): number {
  return spec.precision ?? decimalsOf(spec.step);
}

/** Begrenzt auf [min, max] und rundet auf die Anzeige-Genauigkeit (keine 0.30000000000000004). */
export function clampValue(v: number, spec: NumberSpec): number {
  const p = 10 ** Math.max(precisionOf(spec), decimalsOf(spec.step));
  const clamped = Math.min(spec.max, Math.max(spec.min, v));
  return Math.round(clamped * p) / p;
}

/** Rundet auf das Raster (`step`) ab `min` und begrenzt. */
export function snapToStep(v: number, spec: NumberSpec): number {
  const n = Math.round((v - spec.min) / spec.step);
  return clampValue(spec.min + n * spec.step, spec);
}

/** Anzeige mit fester Nachkommazahl in der Sprache der Oberfläche („1,50“ bzw. „1.50“). */
export function formatNumber(v: number, precision: number, locale: string): string {
  return v.toLocaleString(locale, {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
    useGrouping: false,
  });
}

/**
 * Liest eine Eingabe: Komma oder Punkt als Dezimaltrenner, typografisches Minus, Einheiten und
 * Leerzeichen werden ignoriert. `null` bei unlesbarer Eingabe.
 */
export function parseNumber(text: string): number | null {
  const cleaned = text
    .trim()
    .replace(/[−–]/g, "-")
    .replace(/[^0-9,.+-]/g, "")
    .replace(",", ".");
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
  const v = Number(cleaned);
  return Number.isFinite(v) ? v : null;
}

/** Slider-Position 0..1 → Wert (linear oder logarithmisch). */
export function positionToValue(pos: number, spec: NumberSpec): number {
  const t = Math.min(1, Math.max(0, pos));
  if (spec.scale === "log") {
    const a = Math.log(spec.min);
    const b = Math.log(spec.max);
    return Math.exp(a + (b - a) * t);
  }
  return spec.min + (spec.max - spec.min) * t;
}

/** Wert → Slider-Position 0..1. */
export function valueToPosition(v: number, spec: NumberSpec): number {
  if (spec.scale === "log") {
    const a = Math.log(spec.min);
    const b = Math.log(spec.max);
    return (Math.log(Math.max(spec.min, Math.min(spec.max, v))) - a) / (b - a);
  }
  return spec.max === spec.min ? 0 : (v - spec.min) / (spec.max - spec.min);
}

/**
 * Rastpunkte: liegt die Position näher als `threshold` (Anteil der Spurbreite) an einem Rastpunkt,
 * wird dessen Wert genommen. So trifft man 1,00× oder 0 ohne Pixelgefummel.
 */
export function snapToDetents(
  v: number,
  spec: NumberSpec,
  detents: readonly number[],
  threshold = 0.015,
): number {
  const pos = valueToPosition(v, spec);
  for (const d of detents) {
    if (Math.abs(valueToPosition(d, spec) - pos) <= threshold) return d;
  }
  return v;
}

/** Faktor für Tastatur/Ziehen: Umschalt = fein (×0,1), Strg/⌘ = grob (×10). */
export function modifierFactor(e: {
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}): number {
  if (e.shiftKey) return 0.1;
  if (e.ctrlKey || e.metaKey) return 10;
  return 1;
}

/** Slider ziehen: Umschalt = fein (×0,1), Alt = schnell (×4), sonst 1:1 zur Spur. */
export function dragFactor(e: { shiftKey: boolean; altKey: boolean }): number {
  if (e.shiftKey) return 0.1;
  if (e.altKey) return 4;
  return 1;
}

/**
 * Ziehen an einer Beschriftung oder am Drehrad: Pixel → Wert. Standard: ein Raster-Schritt pro
 * `pxPerStep` Pixel, mit Modifier-Faktor.
 */
export function dragToValue(
  start: number,
  dxPx: number,
  spec: NumberSpec,
  factor = 1,
  pxPerStep = 2,
): number {
  return clampValue(start + (dxPx / pxPerStep) * spec.step * factor, spec);
}

/** Winkel in Grad zwischen Mittelpunkt und Zeiger (0° = oben, im Uhrzeigersinn). */
export function pointerAngle(cx: number, cy: number, x: number, y: number): number {
  const deg = (Math.atan2(x - cx, cy - y) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/** Kleinste Winkeländerung (−180…180], damit Drehen über 0° hinweg nicht springt. */
export function angleDelta(from: number, to: number): number {
  const d = ((((to - from) % 360) + 540) % 360) - 180;
  return d === -180 ? 180 : d;
}
