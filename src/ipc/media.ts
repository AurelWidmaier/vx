import type { Fingerprint, MediaInfo, MediaKind } from "@vx/shared-types";
import { invoke } from "@tauri-apps/api/core";

/** Ergebnis von `inspect_media` (siehe crates/vx-media/src/lib.rs). */
export interface InspectedMedia {
  name: string;
  kind: MediaKind;
  info: MediaInfo;
  fingerprint: Fingerprint;
}

export const mediaIpc = {
  inspect: (path: string) => invoke<InspectedMedia>("inspect_media", { path }),
};
