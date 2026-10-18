import { invoke } from "@tauri-apps/api/core";

/** Angaben für die Projektkachel auf der Startseite (alle optional, ältere Einträge haben sie nicht). */
export interface RecentInfo {
  /** Pfad des Vorschaubilds im App-Cache. */
  thumbnail?: string;
  /** Länge in Sekunden. */
  duration?: number;
  /** Summe der Mediengrößen in Bytes. */
  mediaSize?: number;
  /** Format, z. B. "9:16". */
  aspect?: string;
}

/** Eintrag der Liste „Zuletzt geöffnet“ (siehe src-tauri/src/project_io.rs). */
export interface RecentProject extends RecentInfo {
  path: string;
  name: string;
  lastOpened: string;
  /** Datei existiert nicht mehr am gespeicherten Ort. */
  missing: boolean;
}

/** Sicherung aus dem Autosave (siehe src-tauri/src/project_io.rs). */
export interface AutosaveInfo {
  projectId: string;
  name: string;
  originalPath: string | null;
  savedAt: string;
}

// Typisierte Wrapper um die Tauri-Commands; Fehler kommen als lesbarer Text.
export const projectIpc = {
  save: (path: string, json: string) => invoke<null>("save_project", { path, json }),
  open: (path: string) => invoke<string>("open_project", { path }),
  listRecent: () => invoke<RecentProject[]>("list_recent_projects"),
  touchRecent: (path: string, name: string, lastOpened: string, info?: RecentInfo) =>
    invoke<null>("touch_recent_project", { path, name, lastOpened, info }),
  removeRecent: (path: string) => invoke<null>("remove_recent_project", { path }),
  writeAutosave: (json: string, originalPath: string | null, savedAt: string) =>
    invoke<null>("write_autosave", { json, originalPath, savedAt }),
  listAutosaves: () => invoke<AutosaveInfo[]>("list_autosaves"),
  readAutosave: (projectId: string) => invoke<string>("read_autosave", { projectId }),
  discardAutosave: (projectId: string) => invoke<null>("discard_autosave", { projectId }),
};
