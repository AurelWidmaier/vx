import { invoke } from "@tauri-apps/api/core";

/** Eintrag der Schriftliste (`src-tauri/src/fonts.rs`, Quelle Fontsource). */
export interface CatalogEntry {
  id: string;
  family: string;
  weights: number[];
  styles: string[];
  subsets: string[];
  category: string;
  license: string;
}

export const fontsIpc = {
  catalog: () => invoke<CatalogEntry[]>("font_catalog"),
  /** Schnitt bereitstellen (lädt fehlende Dateien) → Dateinamen. */
  ensure: (id: string, weight: number, italic: boolean) =>
    invoke<string[]>("ensure_font", { id, weight, italic }),
  read: (id: string, file: string) => invoke<ArrayBuffer>("read_font", { id, file }),
};
