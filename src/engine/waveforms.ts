import type { MediaAsset } from "@vx/shared-types";
import { convertFileSrc } from "@tauri-apps/api/core";
import { create } from "zustand";
import { mediaIpc } from "../ipc/media";
import { cacheKey } from "./thumbnails";

/** Spitzen pro Sekunde (muss zu `vx-media::waveform::PEAKS_PER_SECOND` passen). */
export const PEAKS_PER_SECOND = 100;

type Entry = { state: "pending" } | { state: "ready"; peaks: Uint8Array } | { state: "error" };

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
        (buf) => setEntry(key, { state: "ready", peaks: new Uint8Array(buf) }),
        (err: unknown) =>
          setEntry(key, String(err).includes("abgebrochen") ? null : { state: "error" }),
      );
  }
}

export function useWaveform(asset: MediaAsset | undefined): Uint8Array | undefined {
  const entry = useWaveforms((s) => (asset ? s.byKey[cacheKey(asset.fingerprint)] : undefined));
  return entry?.state === "ready" ? entry.peaks : undefined;
}
