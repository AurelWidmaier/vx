import type { Clip, Keyframe, TimeMap } from "@vx/shared-types";
import { FLICKS_PER_SECOND } from "./time";

/**
 * Zeitabbildung eines Clips (Ausgabezeit ab Clipanfang ↔ Quellzeit) für das Bearbeiten (Teilen,
 * Trimmen, Marker, Keyframes). Gleiche Rechnung wie `vx_core::timemap` (Vorschau und Export rendern
 * über `resolve()` in Rust): Kurven-Keyframes in Quellzeit, Tempo linear dazwischen (Hold = Stufe),
 * je Abschnitt geschlossen gelöst. Tests prüfen dieselben Werte wie in Rust.
 */

export const MIN_SPEED = 0.1;
export const MAX_SPEED = 100;

const clampSpeed = (v: number) => Math.min(MAX_SPEED, Math.max(MIN_SPEED, v));
const secs = (f: number) => f / FLICKS_PER_SECOND;
const flicks = (s: number) => Math.round(s * FLICKS_PER_SECOND);

interface Segment {
  s0: number;
  s1: number;
  v0: number;
  k: number;
}

const vAt = (seg: Segment, s: number) => clampSpeed(seg.v0 + seg.k * (s - seg.s0));

function timeTo(seg: Segment, s: number): number {
  return Math.abs(seg.k) < 1e-12 ? (s - seg.s0) / seg.v0 : Math.log(vAt(seg, s) / seg.v0) / seg.k;
}

function sourceAfter(seg: Segment, t: number): number {
  return Math.abs(seg.k) < 1e-12
    ? seg.s0 + seg.v0 * t
    : seg.s0 + (seg.v0 / seg.k) * (Math.exp(seg.k * t) - 1);
}

function segments(keyframes: readonly Keyframe<number>[], from: number): Segment[] {
  const points = keyframes.map((k) => ({ s: secs(k.t), v: clampSpeed(k.v), interp: k.interp }));
  if (points.length === 0) return [{ s0: from, s1: Infinity, v0: 1, k: 0 }];
  const out: Segment[] = [];
  if (from < points[0].s) out.push({ s0: from, s1: points[0].s, v0: points[0].v, k: 0 });
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]];
    if (b.s <= from) continue;
    const k = a.interp === "hold" || b.s <= a.s ? 0 : (b.v - a.v) / (b.s - a.s);
    const start = Math.max(a.s, from);
    out.push({ s0: start, s1: b.s, v0: clampSpeed(a.v + k * (start - a.s)), k });
  }
  const last = points[points.length - 1];
  out.push({ s0: Math.max(last.s, from), s1: Infinity, v0: last.v, k: 0 });
  return out;
}

/** Quellzeit zur Ausgabezeit `local` (Flicks ab Clipanfang). */
export function sourceAt(map: TimeMap, sourceIn: number, local: number): number {
  if (map.kind === "constant") return sourceIn + Math.round(local * map.speed);
  let remaining = Math.max(0, secs(local));
  for (const seg of segments(map.keyframes, secs(sourceIn))) {
    const span = Number.isFinite(seg.s1) ? timeTo(seg, seg.s1) : Infinity;
    if (remaining <= span) return flicks(sourceAfter(seg, remaining));
    remaining -= span;
  }
  return sourceIn;
}

/** Ausgabezeit zur Quellzeit `source` (Umkehrung von `sourceAt`). */
export function localAt(map: TimeMap, sourceIn: number, source: number): number {
  if (map.kind === "constant") return Math.round((source - sourceIn) / map.speed);
  const target = secs(source);
  let t = 0;
  for (const seg of segments(map.keyframes, secs(sourceIn))) {
    if (target <= seg.s1) return flicks(t + timeTo(seg, target));
    t += timeTo(seg, seg.s1);
  }
  return flicks(t);
}

/** Quellbereich eines Clips der Länge `duration`. */
export const sourceSpan = (map: TimeMap, sourceIn: number, duration: number) =>
  sourceAt(map, sourceIn, duration) - sourceIn;

/** Cliplänge für einen Quellbereich (gleicher Inhalt, andere Zeitabbildung). */
export const durationFor = (map: TimeMap, sourceIn: number, span: number) =>
  localAt(map, sourceIn, sourceIn + span);

/** Mittleres Tempo eines Clips (Anzeige, Näherung für Bildstreifen/Tonlinie bei Kurven). */
export function averageSpeed(clip: Clip): number {
  if (clip.type !== "media") return 1;
  if (clip.timeMap.kind === "constant") return clip.timeMap.speed;
  return clip.duration > 0
    ? sourceSpan(clip.timeMap, clip.sourceIn, clip.duration) / clip.duration
    : 1;
}

/** Quellzeit am Clip-Ende → Quellbeginn, ab dem `back` Ausgabezeit bis `sourceIn` vergeht (Trim links). */
export function sourceBefore(map: TimeMap, sourceIn: number, back: number): number {
  if (map.kind === "constant") return sourceIn - Math.round(back * map.speed);
  // Bisektion: localAt ist streng monoton in der Startzeit.
  let [lo, hi] = [0, sourceIn];
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (localAt(map, mid, sourceIn) > back) lo = mid;
    else hi = mid;
  }
  return Math.round(hi);
}
