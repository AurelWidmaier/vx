import { invoke } from "@tauri-apps/api/core";

/** Tastenprofile (`shortcuts.json` im Konfigurationsordner) und Profil-Export/-Import. */
export const shortcutsIpc = {
  /** `null` = noch keine Datei. */
  read: () => invoke<string | null>("read_shortcuts"),
  write: (json: string) => invoke<null>("write_shortcuts", { json }),
  readFile: (path: string) => invoke<string>("read_json_file", { path }),
  writeFile: (path: string, json: string) => invoke<null>("write_json_file", { path, json }),
};
