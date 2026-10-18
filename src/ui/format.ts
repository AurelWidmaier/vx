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

const FLICKS_PER_SECOND = 705_600_000;

/** Dauer kompakt wie in Medienbrowsern: „0:09“, „12:34“, „1:02:03“ (abgerundet auf Sekunden). */
export function formatDuration(flicks: number): string {
  const total = Math.floor(flicks / FLICKS_PER_SECOND);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** Dateigröße kompakt: „69 KB“, „33,4 MB“, „2,2 GB“ (1000er-Schritte wie im Explorer-Detail, je Sprache). */
export function formatBytes(bytes: number, locale: string): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = Math.max(0, bytes);
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  const digits = i === 0 || v >= 100 ? 0 : 1;
  return `${v.toLocaleString(locale, { maximumFractionDigits: digits })} ${units[i]}`;
}
