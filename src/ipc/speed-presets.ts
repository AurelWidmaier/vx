import { invoke } from "@tauri-apps/api/core";

/** Eigene Tempo-Kurven-Vorlagen (`speed-presets.json` im Konfigurationsordner). */
export const speedPresetsIpc = {
  /** `null` = noch keine Datei. */
  read: () => invoke<string | null>("read_speed_presets"),
  write: (json: string) => invoke<null>("write_speed_presets", { json }),
  readFile: (path: string) => invoke<string>("read_json_file", { path }),
  writeFile: (path: string, json: string) => invoke<null>("write_json_file", { path, json }),
};

/** Eigene Farb-Voreinstellungen (`color-presets.json` im Konfigurationsordner). */
export const colorPresetsIpc = {
  /** `null` = noch keine Datei. */
  read: () => invoke<string | null>("read_color_presets"),
  write: (json: string) => invoke<null>("write_color_presets", { json }),
};
