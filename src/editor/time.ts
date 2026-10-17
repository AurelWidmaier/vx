import type { Rational } from "@vx/shared-types";

/**
 * Bildgenaue Zeitrechnung für Bearbeitungsbefehle im Frontend. Gleiche Regeln wie
 * `vx-core::time` (dort die Referenz; `src/engine/core.test.ts` vergleicht beide).
 * Rechnet mit BigInt: Flicks × Nenner sprengt sonst schnell die 2^53 exakter JS-Zahlen.
 */
export const FLICKS_PER_SECOND = 705_600_000;
const F = BigInt(FLICKS_PER_SECOND);

/** Division mit Rundung zur nächsten ganzen Zahl (halbe Werte nach +∞), `d` > 0. */
function divRound(n: bigint, d: bigint): bigint {
  const q = (2n * n + d) / (2n * d);
  // BigInt-Division schneidet Richtung 0 ab; für negative Werte auf floor korrigieren.
  return 2n * n + d < 0n && (2n * n + d) % (2n * d) !== 0n ? q - 1n : q;
}

function divFloor(n: bigint, d: bigint): bigint {
  const q = n / d;
  return n < 0n && n % d !== 0n ? q - 1n : q;
}

export function frameToFlicks(frame: number, rate: Rational): number {
  return Number(divRound(BigInt(frame) * F * BigInt(rate.den), BigInt(rate.num)));
}

export function flicksToFrame(t: number, rate: Rational, rounding: "floor" | "nearest"): number {
  const n = BigInt(Math.round(t)) * BigInt(rate.num);
  const d = F * BigInt(rate.den);
  return Number(rounding === "floor" ? divFloor(n, d) : divRound(n, d));
}

/** Rastet auf die nächste Frame-Grenze ein. */
export function snapToFrame(t: number, rate: Rational): number {
  return frameToFlicks(flicksToFrame(t, rate, "nearest"), rate);
}

/** Größte Frame-Grenze ≤ t (z. B. Clip-Länge, die die Quelle nicht überschreiten darf). */
export function floorToFrame(t: number, rate: Rational): number {
  return frameToFlicks(flicksToFrame(t, rate, "floor"), rate);
}

export const secondsToFlicks = (s: number) => Math.round(s * FLICKS_PER_SECOND);
export const flicksToSeconds = (t: number) => t / FLICKS_PER_SECOND;

/** Dauer als „hh:mm:ss:ff“ (ohne Drop-Frame) für Clip-Beschriftungen, z. B. „00:00:24:11“. */
export function formatClipDuration(t: number, rate: Rational): string {
  const frames = flicksToFrame(t, rate, "floor");
  const fps = Math.round(rate.num / rate.den);
  const pad = (n: number) => String(n).padStart(2, "0");
  const ff = frames % fps;
  const total = Math.floor(frames / fps);
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}:${pad(ff)}`;
}
