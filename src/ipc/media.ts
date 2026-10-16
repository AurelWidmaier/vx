import type { MediaInfo, MediaKind } from "@vx/shared-types";
import { invoke } from "@tauri-apps/api/core";

/** Ergebnis von `probe_media` (siehe crates/vx-media/src/probe.rs). */
export interface ProbeResult {
  kind: MediaKind;
  info: MediaInfo;
}

export const mediaIpc = {
  probe: (path: string) => invoke<ProbeResult>("probe_media", { path }),
};
