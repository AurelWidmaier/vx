import type { MediaAsset } from "@vx/shared-types";
import { convertFileSrc } from "@tauri-apps/api/core";
import { create } from "zustand";
import { mediaIpc } from "../ipc/media";
import { cacheKey } from "./thumbnails";

/**
 * Waveform-Daten (Format `.vxpk` v2, siehe crates/vx-media/src/waveform.rs):
 * je Abschnitt und Kanal Minimum, Maximum (±127) und RMS (0..255).
 */
export interface WaveData {
  bucketsPerSecond: number;
  channels: number;
  count: number;
  /** Rohdaten ab dem Kopf: [min i8, max i8, rms u8] × Kanäle × Abschnitte. */
  data: Uint8Array;
}

export function parseWaveData(buf: ArrayBuffer): WaveData {
  const view = new DataView(buf);
  const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
  if (magic !== "VXPK" || view.getUint8(4) !== 2) throw new Error("Unbekanntes Waveform-Format");
  return {
    channels: view.getUint8(5),
    bucketsPerSecond: view.getUint16(6, true),
    count: view.getUint32(8, true),
    data: new Uint8Array(buf, 12),
  };
}

/** Zusammengefasste Werte eines Bereichs: Spitzen (-1..1) und RMS (0..1) über alle Kanäle. */
export function summarize(
  w: WaveData,
  from: number,
  to: number,
): { min: number; max: number; rms: number } {
  let min = 0;
  let max = 0;
  let sumSq = 0;
  let n = 0;
  const end = Math.min(to, w.count);
  for (let b = Math.max(0, from); b < end; b++) {
    for (let c = 0; c < w.channels; c++) {
      const o = (b * w.channels + c) * 3;
      const lo = (w.data[o] << 24) >> 24; // als i8 lesen
      const hi = (w.data[o + 1] << 24) >> 24;
      const r = w.data[o + 2] / 255;
      if (lo < min) min = lo;
      if (hi > max) max = hi;
      sumSq += r * r;
      n++;
    }
  }
  return { min: min / 127, max: max / 127, rms: n > 0 ? Math.sqrt(sumSq / n) : 0 };
}

/** Ab hier wird die Balkenspitze orange (laut) bzw. rot (Übersteuerung), in dBFS nach Lautstärke. */
export const HOT_DB = -3;
export const CLIP_DB = -0.5;

/** Farb-Token für einen Spitzenpegel (linear, 1 = 0 dBFS). */
export function levelToken(peak: number): string {
  const db = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
  return db >= CLIP_DB ? "--wave-clip" : db >= HOT_DB ? "--wave-hot" : "--wave-bar";
}

type Entry = { state: "pending" } | { state: "ready"; wave: WaveData } | { state: "error" };

export const useWaveforms = create<{ byKey: Record<string, Entry> }>()(() => ({ byKey: {} }));

const setEntry = (key: string, entry: Entry | null) =>
  useWaveforms.setState((s) => {
    const byKey = Object.fromEntries(Object.entries(s.byKey).filter(([k]) => k !== key));
    return { byKey: entry ? { ...byKey, [key]: entry } : byKey };
  });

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
        (buf) => setEntry(key, { state: "ready", wave: parseWaveData(buf) }),
        (err: unknown) =>
          setEntry(key, String(err).includes("abgebrochen") ? null : { state: "error" }),
      );
  }
}

export function useWaveform(asset: MediaAsset | undefined): WaveData | undefined {
  const entry = useWaveforms((s) => (asset ? s.byKey[cacheKey(asset.fingerprint)] : undefined));
  return entry?.state === "ready" ? entry.wave : undefined;
}
