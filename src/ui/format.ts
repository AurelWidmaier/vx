import type { Rational } from "@vx/shared-types";

/** „30 fps“, „29,97 fps“ (je nach Sprache mit Komma oder Punkt). */
export function formatFrameRate(rate: Rational, locale: string): string {
  const fps = rate.num / rate.den;
  return `${fps.toLocaleString(locale, { maximumFractionDigits: 3 })} fps`;
}

/** Gekürztes Seitenverhältnis, z. B. 1080×1920 → „9:16“. */
export function formatAspect(width: number, height: number): string {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const g = gcd(width, height) || 1;
  return `${width / g}:${height / g}`;
}
