import type { Clip, CurveMode, SpeedPoint, TimeMap } from "@vx/shared-types";
import { FLICKS_PER_SECOND } from "./time";

/**
 * Zeitabbildung eines Clips (Ausgabezeit ab Clipanfang ↔ Quellzeit) fürs Bearbeiten (Teilen,
 * Trimmen, Marker, Keyframes, Live-Dauer im Kurven-Editor). Port von `vx_core::timemap` – gleiche
 * PCHIP-Interpolation im Log-Raum, gleiche Tabelle (2048 Stützstellen); Tests prüfen dieselben Werte.
 * Gerendert wird immer über `resolve()` in Rust.
 */

export const MIN_CURVE_SPEED = 0.1;
export const MAX_CURVE_SPEED = 10;
const TABLE_STEPS = 2048;

const secs = (f: number) => f / FLICKS_PER_SECOND;
const flicks = (s: number) => Math.round(s * FLICKS_PER_SECOND);
const clampSpeed = (v: number) => Math.min(MAX_CURVE_SPEED, Math.max(MIN_CURVE_SPEED, v));

/** Steigungen der monotonen kubischen Interpolation (Fritsch–Carlson). */
export function pchipSlopes(xs: number[], ys: number[]): number[] {
  const n = xs.length;
  if (n < 2) return new Array<number>(n).fill(0);
  const h = xs.slice(0, -1).map((x, k) => Math.max(xs[k + 1] - x, 1e-12));
  const delta = h.map((hk, k) => (ys[k + 1] - ys[k]) / hk);
  if (n === 2) return [delta[0], delta[0]];
  const d = new Array<number>(n).fill(0);
  for (let k = 1; k < n - 1; k++) {
    if (delta[k - 1] * delta[k] <= 0) continue;
    const w1 = 2 * h[k] + h[k - 1];
    const w2 = h[k] + 2 * h[k - 1];
    d[k] = (w1 + w2) / (w1 / delta[k - 1] + w2 / delta[k]);
  }
  const end = (h0: number, h1: number, d0: number, d1: number) => {
    let v = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
    if (Math.sign(v) !== Math.sign(d0) || d0 === 0) v = 0;
    else if (Math.sign(d0) !== Math.sign(d1) && Math.abs(v) > 3 * Math.abs(d0)) v = 3 * d0;
    return v;
  };
  d[0] = end(h[0], h[1], delta[0], delta[1]);
  d[n - 1] = end(h[n - 2], h[n - 3], delta[n - 2], delta[n - 3]);
  return d;
}

/** Tempo-Funktion einer Kurve: x ∈ [0, 1] → Geschwindigkeit (0,1 … 10). */
export function speedFunction(points: readonly SpeedPoint[]): (x: number) => number {
  const pts = [...points].sort((a, b) => a.x - b.x);
  const xs = pts.map((p) => Math.min(1, Math.max(0, p.x)));
  const ys = pts.map((p) => Math.log10(clampSpeed(p.speed)));
  const modes: CurveMode[] = pts.map((p) => p.mode);
  const ds = pchipSlopes(xs, ys);
  const n = xs.length;
  const logAt = (x: number): number => {
    if (n === 0) return 0;
    if (n === 1 || x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i + 1 < n && xs[i + 1] <= x) i++;
    const h = xs[i + 1] - xs[i];
    if (h <= 0) return ys[i + 1];
    const t = (x - xs[i]) / h;
    if (modes[i] === "hold") return ys[i];
    if (modes[i] === "linear") return ys[i] + (ys[i + 1] - ys[i]) * t;
    const [t2, t3] = [t * t, t * t * t];
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i] +
      (t3 - 2 * t2 + t) * h * ds[i] +
      (-2 * t3 + 3 * t2) * ys[i + 1] +
      (t3 - t2) * h * ds[i + 1]
    );
  };
  return (x) => clampSpeed(Math.pow(10, logAt(x)));
}

/** Kumulative Ausgabezeit je Quell-Anteil (Einheit: Quellstrecken), wie `CurveTable` in Rust. */
export class CurveTable {
  readonly t: Float64Array;
  readonly speed: (x: number) => number;

  constructor(points: readonly SpeedPoint[]) {
    this.speed = speedFunction(points);
    this.t = new Float64Array(TABLE_STEPS + 1);
    let acc = 0;
    let prev = 1 / this.speed(0);
    for (let i = 1; i <= TABLE_STEPS; i++) {
      const cur = 1 / this.speed(i / TABLE_STEPS);
      acc += (prev + cur) / 2 / TABLE_STEPS;
      this.t[i] = acc;
      prev = cur;
    }
  }

  get total(): number {
    return this.t[TABLE_STEPS];
  }

  timeAt(x: number): number {
    const p = Math.min(1, Math.max(0, x)) * TABLE_STEPS;
    const i = Math.min(Math.floor(p), TABLE_STEPS - 1);
    return this.t[i] + (this.t[i + 1] - this.t[i]) * (p - i);
  }

  xAt(time: number): number {
    const tt = Math.min(this.total, Math.max(0, time));
    // erstes i mit t[i] > tt (partition_point), dann ein Schritt zurück
    let [lo, hi] = [0, TABLE_STEPS + 1];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.t[mid] <= tt) lo = mid + 1;
      else hi = mid;
    }
    const i = Math.min(Math.max(lo, 1), TABLE_STEPS) - 1;
    const [a, b] = [this.t[i], this.t[i + 1]];
    return (i + (b > a ? (tt - a) / (b - a) : 0)) / TABLE_STEPS;
  }
}

// Kleiner Zwischenspeicher: dieselbe Kurve wird beim Zeichnen/Ziehen oft gefragt.
const tables = new WeakMap<readonly SpeedPoint[], CurveTable>();
export function curveTable(points: readonly SpeedPoint[]): CurveTable {
  let table = tables.get(points);
  if (!table) {
    table = new CurveTable(points);
    tables.set(points, table);
  }
  return table;
}

type CurveMap = Extract<TimeMap, { kind: "curve" }>;

/**
 * Kurve eines Clips der Länge `duration` (wie `CurveClip` in Rust): gespeicherte Quellstrecke gilt
 * exakt, die Ausgabe wird auf die (auf ganze Bilder gerundete) Länge gestaucht; ohne gespeicherte
 * Strecke folgt sie aus Länge / ∫ dx / v(x). Zeiten in Sekunden.
 */
function curveClip(map: CurveMap, duration: number) {
  const table = curveTable(map.points);
  const d = secs(duration);
  const span = map.sourceSpan !== undefined ? secs(map.sourceSpan) : d / table.total;
  return {
    table,
    span,
    xAt: (local: number) => (d <= 0 ? 0 : table.xAt((local / d) * table.total)),
    localAt: (x: number) => (table.timeAt(x) / table.total) * d,
    /** tatsächliches Tempo bei x (Kurvenwert × Stauchung durch die Rundung) */
    speed: (x: number) => table.speed(x) * (d > 0 ? (span * table.total) / d : 1),
  };
}

/** Quellstrecke eines Clips der Länge `duration`. */
export function sourceSpan(map: TimeMap, duration: number): number {
  if (map.kind === "constant") return Math.round(duration * map.speed);
  if (map.kind === "freeze") return 0;
  return map.sourceSpan ?? flicks(secs(duration) / curveTable(map.points).total);
}

/** Natürliche Cliplänge, die eine Quellstrecke `span` mit dieser Abbildung abspielt. */
export function durationFor(map: TimeMap, span: number): number {
  if (map.kind === "freeze") return 0; // Standbild: keine natürliche Länge
  return map.kind === "constant"
    ? Math.round(span / map.speed)
    : flicks(secs(span) * curveTable(map.points).total);
}

/**
 * Länge, bei der ein Clip (jetzt `duration` lang) die Quellstrecke `span` abspielt – bei gleicher
 * Form und Stauchung (Trimmen: die Kurve skaliert mit). Konstant: `span / Tempo`.
 */
export function durationForSpan(map: TimeMap, duration: number, span: number): number {
  const current = sourceSpan(map, duration);
  return current > 0 ? Math.round((duration * span) / current) : 0;
}

/** Abbildung mit neuer Quellstrecke (Kurven speichern sie; konstant: unverändert). */
export function withSourceSpan(map: TimeMap, span: number): TimeMap {
  return map.kind === "curve" ? { ...map, sourceSpan: Math.round(span) } : map;
}

/** Quellzeit zur Ausgabezeit `local` eines Clips der Länge `duration`. */
export function sourceAt(map: TimeMap, sourceIn: number, duration: number, local: number): number {
  if (map.kind === "constant") return sourceIn + Math.round(local * map.speed);
  if (map.kind === "freeze") return sourceIn;
  const c = curveClip(map, duration);
  return sourceIn + flicks(c.xAt(secs(local)) * c.span);
}

/** Ausgabezeit zur Quellzeit `source` (Umkehrung von `sourceAt`). */
export function localAt(map: TimeMap, sourceIn: number, duration: number, source: number): number {
  if (map.kind === "constant") return Math.round((source - sourceIn) / map.speed);
  if (map.kind === "freeze") return 0;
  const c = curveClip(map, duration);
  if (c.span <= 0) return 0;
  return flicks(c.localAt(secs(source - sourceIn) / c.span));
}

/** Tatsächliches Tempo an der Quellzeit `source` (wie `vx_core::timemap::speed_at`). */
export function speedAt(map: TimeMap, sourceIn: number, duration: number, source: number): number {
  if (map.kind === "constant") return map.speed;
  if (map.kind === "freeze") return 0;
  const c = curveClip(map, duration);
  return c.speed(c.span > 0 ? secs(source - sourceIn) / c.span : 0);
}

/** Mittleres Tempo eines Clips (Anzeige). */
export function averageSpeed(clip: Clip): number {
  if (clip.type !== "media") return 1;
  if (clip.timeMap.kind === "constant") return clip.timeMap.speed;
  return clip.duration > 0 ? sourceSpan(clip.timeMap, clip.duration) / clip.duration : 1;
}

/**
 * Quellzeit eines Clips zur Ausgabezeit `local` – inkl. Umkehren (wie
 * `vx_core::timemap::clip_source_at`): umgekehrt = Ende − Vorwärtsweg − 1 Flick, so kommt das
 * letzte Bild des Bereichs zuerst. Clips ohne Quelle: `local`.
 */
export function clipSourceAt(clip: Clip, local: number): number {
  if (clip.type !== "media") return local;
  const forward = sourceAt(clip.timeMap, clip.sourceIn, clip.duration, local);
  if (!clip.reversed) return forward;
  const span = sourceSpan(clip.timeMap, clip.duration);
  return Math.max(clip.sourceIn, clip.sourceIn + span - (forward - clip.sourceIn) - 1);
}

/** Ausgabezeit zur Quellzeit `source` eines Clips (Umkehrung von `clipSourceAt`). */
export function clipLocalAt(clip: Clip, source: number): number {
  if (clip.type !== "media") return source;
  if (!clip.reversed) return localAt(clip.timeMap, clip.sourceIn, clip.duration, source);
  const span = sourceSpan(clip.timeMap, clip.duration);
  const forward = clip.sourceIn + span - (source - clip.sourceIn) - 1;
  return localAt(clip.timeMap, clip.sourceIn, clip.duration, forward);
}

/**
 * Kurve an der Stelle `xc` (Anteil der Quellstrecke, 0 < xc < 1) teilen: jede Hälfte bekommt die
 * Punkte ihres Bereichs neu auf 0…1 normalisiert plus einen Randpunkt mit dem Tempo an der
 * Schnittstelle (Modus des geschnittenen Abschnitts).
 */
export function splitCurve(
  points: readonly SpeedPoint[],
  xc: number,
  newId: () => string,
): [SpeedPoint[], SpeedPoint[]] {
  const sorted = [...points].sort((a, b) => a.x - b.x);
  const v = speedFunction(sorted)(xc);
  const mode = [...sorted].reverse().find((p) => p.x <= xc)?.mode ?? "smooth";
  const left: SpeedPoint[] = sorted
    .filter((p) => p.x < xc - 1e-9)
    .map((p) => ({ ...p, x: p.x / xc }))
    .concat({ id: newId(), x: 1, speed: v, mode });
  const right: SpeedPoint[] = [{ id: newId(), x: 0, speed: v, mode }].concat(
    sorted
      .filter((p) => p.x > xc + 1e-9)
      .map((p) => ({ ...p, id: newId(), x: (p.x - xc) / (1 - xc) })),
  );
  left[0].x = 0;
  right[right.length - 1].x = 1;
  return [left, right];
}
