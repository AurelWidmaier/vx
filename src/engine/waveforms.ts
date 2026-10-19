import type { MediaAsset } from "@vx/shared-types";
import { convertFileSrc } from "@tauri-apps/api/core";
import { create } from "zustand";
import { mediaIpc } from "../ipc/media";
import { cacheKey } from "./thumbnails";

/**
 * Peak-Pyramide (Format `.vxpk` v3, siehe crates/vx-media/src/waveform.rs).
 * Nur Daten und Rechnen – gezeichnet wird in `src/panels/timeline/AudioWaveform.tsx`.
 */
export interface PeakLevel {
  /** Samples pro Peak. */
  samplesPerPeak: number;
  count: number;
  /** [min, max] × Kanäle × Peaks, ±32768 = Vollaussteuerung. */
  data: Int16Array;
}

export interface PeakPyramid {
  sampleRate: number;
  channels: number;
  totalFrames: number;
  /** Feinste Stufe zuerst. */
  levels: PeakLevel[];
  /** Höchster Spitzenwert der ganzen Datei (0..1), für die Normalisierung. */
  maxPeak: number;
}

/** Zeitpunkt in Quellzeit (Sekunden) mit Stärke 0..1 – für Peak- und später Beat-Marker. */
export interface WaveMarker {
  time: number;
  strength: number;
}

export function parsePeakPyramid(buf: ArrayBuffer): PeakPyramid {
  const view = new DataView(buf);
  const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
  if (magic !== "VXPK" || view.getUint8(4) !== 3) throw new Error("Unbekanntes Waveform-Format");
  const channels = view.getUint8(5);
  const levelCount = view.getUint8(16);
  const levels: PeakLevel[] = [];
  for (let l = 0; l < levelCount; l++) {
    const o = 20 + l * 12;
    const count = view.getUint32(o + 4, true);
    levels.push({
      samplesPerPeak: view.getUint32(o, true),
      count,
      data: new Int16Array(buf, view.getUint32(o + 8, true), count * channels * 2),
    });
  }
  const top = levels[levels.length - 1];
  let max = 0;
  for (let i = 0; top && i < top.data.length; i++) max = Math.max(max, Math.abs(top.data[i]));
  return {
    sampleRate: view.getUint32(8, true),
    channels,
    totalFrames: view.getUint32(12, true),
    levels,
    maxPeak: Math.min(1, max / 32768),
  };
}

/** Gröbste Stufe, deren Peaks noch höchstens so lang sind wie eine Säule (nie strecken). */
export function pickLevel(p: PeakPyramid, samplesPerColumn: number): PeakLevel {
  let best = p.levels[0];
  for (const level of p.levels) if (level.samplesPerPeak <= samplesPerColumn) best = level;
  return best;
}

/**
 * Spitzenpegel (0..1, über alle Kanäle) je Säule. Säule `i` deckt die Quellzeit
 * `[start + i·step, start + (i+1)·step)` in Sekunden ab. Jede Säule wird aus den Peaks der passenden
 * Stufe neu zusammengefasst (Maximum) – so bleibt die Form bei jedem Zoom korrekt.
 */
export function columnPeaks(
  p: PeakPyramid,
  start: number,
  step: number,
  columns: number,
  /** Speed Ramp: Säulengrenzen (Ausgabezeit) → Quellzeit; ohne = linear. */
  map: (t: number) => number = (t) => t,
): Float32Array {
  const out = new Float32Array(Math.max(0, columns));
  // Etwa 4 Peaks je Säule: die Säulengrenzen treffen dann genau genug (Fehler ≤ ¼ Säule).
  // Bei einer Kurve zählt die mittlere Quellzeit je Säule.
  const sourceStep = columns > 0 ? (map(start + columns * step) - map(start)) / columns : step;
  const level = pickLevel(p, (Math.max(sourceStep, 1e-6) * p.sampleRate) / 4);
  const ch = p.channels;
  const perSecond = p.sampleRate / level.samplesPerPeak;
  for (let i = 0; i < columns; i++) {
    const t0 = map(start + i * step);
    const t1 = map(start + (i + 1) * step);
    const from = Math.max(0, Math.floor(t0 * perSecond));
    // Mindestens ein Peak pro Säule (beim starken Hineinzoomen teilen sich Säulen einen Peak).
    // Jeder Peak gehört zu der Säule, in der er beginnt – keine Doppelzählung an den Grenzen.
    const to = Math.min(level.count, Math.max(from + 1, Math.floor(t1 * perSecond)));
    let peak = 0;
    for (let k = from * ch * 2; k < to * ch * 2; k++) {
      const v = Math.abs(level.data[k]);
      if (v > peak) peak = v;
    }
    out[i] = peak / 32768;
  }
  return out;
}

/** Einstellungen der Peak-Marker. */
export interface MarkerOptions {
  /** Mindestpegel relativ zum lautesten Peak der Datei (0..1). */
  threshold: number;
  /** Mindestabstand zwischen zwei Markern in Sekunden. */
  minDistance: number;
}

/**
 * Peak-Marker: lokale Maxima über der Schwelle, mit Mindestabstand (lautere zuerst, leisere in der
 * Nähe entfallen). Ergebnis zeitlich sortiert. Rechnet auf einer Stufe mit ~20 ms Auflösung.
 */
export function detectPeakMarkers(p: PeakPyramid, opts: MarkerOptions): WaveMarker[] {
  if (p.maxPeak <= 0) return [];
  const level = pickLevel(p, 0.02 * p.sampleRate);
  const ch = p.channels;
  const values = new Float32Array(level.count);
  for (let i = 0; i < level.count; i++) {
    let v = 0;
    for (let k = i * ch * 2; k < (i + 1) * ch * 2; k++) v = Math.max(v, Math.abs(level.data[k]));
    values[i] = v / 32768 / p.maxPeak;
  }
  const candidates: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v < opts.threshold) continue;
    if ((i > 0 && values[i - 1] > v) || (i + 1 < values.length && values[i + 1] >= v)) continue;
    candidates.push(i);
  }
  candidates.sort((a, b) => values[b] - values[a]);
  const secondsPerPeak = level.samplesPerPeak / p.sampleRate;
  const chosen: WaveMarker[] = [];
  for (const i of candidates) {
    const time = (i + 0.5) * secondsPerPeak;
    if (chosen.some((m) => Math.abs(m.time - time) < opts.minDistance)) continue;
    chosen.push({ time, strength: values[i] });
  }
  return chosen.sort((a, b) => a.time - b.time);
}

type Entry =
  | { state: "pending" }
  | { state: "ready"; peaks: PeakPyramid; markers: WaveMarker[] }
  | { state: "error" };

export const useWaveforms = create<{ byKey: Record<string, Entry> }>()(() => ({ byKey: {} }));

const setEntry = (key: string, entry: Entry | null) =>
  useWaveforms.setState((s) => {
    const byKey = Object.fromEntries(Object.entries(s.byKey).filter(([k]) => k !== key));
    return { byKey: entry ? { ...byKey, [key]: entry } : byKey };
  });

/** Peak-Marker: nur deutliche Spitzen (≥ −2,5 dB unter dem Dateimaximum), höchstens ~3 pro Sekunde. */
export const PEAK_MARKERS: MarkerOptions = { threshold: 0.75, minDistance: 0.35 };

/** Fordert Waveforms für alle Medien mit Ton an (jede nur einmal pro Sitzung). */
export function ensureWaveforms(assets: MediaAsset[]): void {
  for (const asset of assets) {
    if (!asset.info.audio || asset.kind === "image") continue;
    const key = cacheKey(asset.fingerprint);
    if (useWaveforms.getState().byKey[key]) continue;
    setEntry(key, { state: "pending" });
    mediaIpc
      .requestWaveform(asset.path, key)
      .then((path) => fetch(convertFileSrc(path)))
      .then((res) => res.arrayBuffer())
      .then(
        (buf) => {
          const peaks = parsePeakPyramid(buf);
          setEntry(key, { state: "ready", peaks, markers: detectPeakMarkers(peaks, PEAK_MARKERS) });
        },
        (err: unknown) =>
          setEntry(key, String(err).includes("abgebrochen") ? null : { state: "error" }),
      );
  }
}

export function useWaveform(
  asset: MediaAsset | undefined,
): { peaks: PeakPyramid; markers: WaveMarker[] } | undefined {
  const entry = useWaveforms((s) => (asset ? s.byKey[cacheKey(asset.fingerprint)] : undefined));
  return entry?.state === "ready" ? entry : undefined;
}
