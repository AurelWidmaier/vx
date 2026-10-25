import type { Fingerprint, MediaAsset, MediaClip, MediaInfo, MediaKind } from "@vx/shared-types";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";

/** Ergebnis von `inspect_media` (siehe crates/vx-media/src/lib.rs). */
export interface InspectedMedia {
  name: string;
  kind: MediaKind;
  info: MediaInfo;
  fingerprint: Fingerprint;
}

/** Raster eines Bildstreifens (siehe crates/vx-media/src/filmstrip.rs). */
export interface FilmstripMeta {
  /** Tatsächlich vorhandene Bilder; Kachel i zeigt die Quellzeit i · interval. */
  count: number;
  interval: number;
  columns: number;
  tileWidth: number;
  tileHeight: number;
}

export interface FilmstripFile {
  path: string;
  meta: FilmstripMeta;
}

/** Zustandsmeldung der Jobqueue (Event `job-update`, siehe crates/vx-jobs). */
export interface JobEvent {
  id: number;
  kind: string;
  label: string;
  /** Frei wählbares Kennzeichen, z. B. Cache-Schlüssel des Mediums. */
  tag: string;
  state: "queued" | "running" | "done" | "failed" | "cancelled";
  progress: number | null;
  error: string | null;
}

export const mediaIpc = {
  inspect: (path: string) => invoke<InspectedMedia>("inspect_media", { path }),
  /** Pfad zum Vorschaubild im App-Cache; wird bei Bedarf im Hintergrund erzeugt. */
  requestThumbnail: (path: string, key: string, duration: number, transfer: string) =>
    invoke<string>("request_thumbnail", { path, key, duration, transfer }),
  /** Bildstreifen (Sprite + Raster) für die Timeline; „coarse“ schnell, „fine“ genau. */
  requestFilmstrip: (
    path: string,
    key: string,
    duration: number,
    transfer: string,
    detail: "coarse" | "fine",
  ) => invoke<FilmstripFile>("request_filmstrip", { path, key, duration, transfer, detail }),
  cancelJobs: (kind: string) => invoke<null>("cancel_jobs", { kind }),
  /** Pfad zur Vorschau-WAV (48 kHz Stereo) im App-Cache; wird bei Bedarf erzeugt. */
  /** Vorschau-Ton eines Clips mit Speed Ramp (wie im Export gerendert, ab Clipanfang). */
  requestCurveAudio: (asset: MediaAsset, clip: MediaClip) =>
    invoke<string>("request_curve_audio", { asset, clip }),
  requestPreviewAudio: (path: string, key: string, tempo = 1) =>
    invoke<string>("request_preview_audio", { path, key, tempo }),
  /** Standbild zur Zeit `t` (Flicks) als PNG nach `path` (wie der Export gerendert). */
  exportStill: (json: string, t: number, path: string) =>
    invoke<null>("export_still", { json, t, path }),
  /** Titelbild rendern wie der Export → Pfad im Cache ("" = kein Cover). */
  renderCover: (json: string) => invoke<string>("render_cover", { json }),
  /** Lautheit (EBU R128) eines Quellbereichs in Sekunden (`vx_media::loudness`). */
  measureLoudness: (path: string, start: number, duration: number, channels: number) =>
    invoke<{ integratedLufs: number; truePeakDb: number }>("measure_loudness", {
      path,
      start,
      duration,
      channels,
    }),
  /**
   * Pfad zum Proxy (H.264, ≤1080p) im App-Cache; wird bei Bedarf im Hintergrund erzeugt.
   * Mit `alpha` doppelt hoch: Farbe oben, Alphakanal unten.
   */
  requestProxy: (
    path: string,
    key: string,
    duration: number,
    transfer: string,
    alpha: boolean,
    codec: string,
  ) => invoke<string>("request_proxy", { path, key, duration, transfer, alpha, codec }),
  /** Pfad zu den Waveform-Spitzen (`.peaks`) im App-Cache; wird bei Bedarf erzeugt. */
  requestWaveform: (path: string, key: string) => invoke<string>("request_waveform", { path, key }),
  /** Gibt genau diese Dateien für `vxmedia://` frei (ersetzt die bisherige Liste). */
  allowMediaPaths: (paths: string[]) => invoke<null>("allow_media_paths", { paths }),
};

/** URL, über die der Player eine Mediendatei stückweise lesen kann (Range-Requests). */
export const mediaUrl = (path: string) => convertFileSrc(path, "vxmedia");
