import type { Fingerprint, MediaAsset } from "@vx/shared-types";
import { convertFileSrc } from "@tauri-apps/api/core";
import { create } from "zustand";
import { mediaIpc } from "../ipc/media";

/**
 * Vorschaubilder gehören nicht ins Projekt, sondern in den Cache. Schlüssel ist der Fingerabdruck:
 * dieselbe Datei in zwei Projekten teilt sich ein Bild, eine geänderte Datei bekommt ein neues.
 */
export const cacheKey = (f: Fingerprint) => `${f.partialHash}-${f.size}`;

type Entry = { state: "pending" } | { state: "ready"; url: string } | { state: "error" };

interface ThumbnailState {
  byKey: Record<string, Entry>;
}

export const useThumbnails = create<ThumbnailState>()(() => ({ byKey: {} }));

const setEntry = (key: string, entry: Entry) =>
  useThumbnails.setState((s) => ({ byKey: { ...s.byKey, [key]: entry } }));

/** Fordert fehlende Vorschaubilder an (jedes nur einmal pro Sitzung). */
export function ensureThumbnails(assets: MediaAsset[]): void {
  const known = useThumbnails.getState().byKey;
  for (const asset of assets) {
    if (asset.kind === "audio") continue; // Audio bekommt später eine Waveform
    const key = cacheKey(asset.fingerprint);
    if (known[key]) continue;
    setEntry(key, { state: "pending" });
    mediaIpc
      .requestThumbnail(
        asset.path,
        key,
        asset.info.duration,
        asset.info.video?.color.transfer ?? "bt709",
      )
      .then(
        (path) => setEntry(key, { state: "ready", url: convertFileSrc(path) }),
        (err: unknown) => {
          if (String(err).includes("abgebrochen")) {
            // Abgebrochen (z. B. Projektwechsel) → beim nächsten Bedarf erneut anfordern.
            useThumbnails.setState((s) => ({
              byKey: Object.fromEntries(Object.entries(s.byKey).filter(([k]) => k !== key)),
            }));
            return;
          }
          console.warn(`Vorschaubild für ${asset.name} fehlgeschlagen`, err);
          setEntry(key, { state: "error" });
        },
      );
  }
}

export function useThumbnailUrl(asset: MediaAsset): string | undefined {
  const entry = useThumbnails((s) => s.byKey[cacheKey(asset.fingerprint)]);
  return entry?.state === "ready" ? entry.url : undefined;
}
