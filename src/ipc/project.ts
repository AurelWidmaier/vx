import { invoke } from "@tauri-apps/api/core";

/** Eintrag der Liste „Zuletzt geöffnet“ (siehe src-tauri/src/project_io.rs). */
export interface RecentProject {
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
  touchRecent: (path: string, name: string, lastOpened: string) =>
    invoke<null>("touch_recent_project", { path, name, lastOpened }),
  removeRecent: (path: string) => invoke<null>("remove_recent_project", { path }),
  writeAutosave: (json: string, originalPath: string | null, savedAt: string) =>
    invoke<null>("write_autosave", { json, originalPath, savedAt }),
  listAutosaves: () => invoke<AutosaveInfo[]>("list_autosaves"),
  readAutosave: (projectId: string) => invoke<string>("read_autosave", { projectId }),
  discardAutosave: (projectId: string) => invoke<null>("discard_autosave", { projectId }),
};
