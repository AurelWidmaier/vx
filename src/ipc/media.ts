import type { Fingerprint, MediaInfo, MediaKind } from "@vx/shared-types";
import { invoke } from "@tauri-apps/api/core";

/** Ergebnis von `inspect_media` (siehe crates/vx-media/src/lib.rs). */
export interface InspectedMedia {
  name: string;
  kind: MediaKind;
  info: MediaInfo;
  fingerprint: Fingerprint;
}

/** Zustandsmeldung der Jobqueue (Event `job-update`, siehe crates/vx-jobs). */
export interface JobEvent {
  id: number;
  kind: string;
  label: string;
  state: "queued" | "running" | "done" | "failed" | "cancelled";
  progress: number | null;
  error: string | null;
}

export const mediaIpc = {
  inspect: (path: string) => invoke<InspectedMedia>("inspect_media", { path }),
  /** Pfad zum Vorschaubild im App-Cache; wird bei Bedarf im Hintergrund erzeugt. */
  requestThumbnail: (path: string, key: string, duration: number, transfer: string) =>
    invoke<string>("request_thumbnail", { path, key, duration, transfer }),
  cancelJobs: (kind: string) => invoke<null>("cancel_jobs", { kind }),
};
