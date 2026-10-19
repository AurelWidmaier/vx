import { invoke } from "@tauri-apps/api/core";

/** Eintrag der LUT-Bibliothek (`src-tauri/src/luts.rs`). */
export interface LutEntry {
  id: string;
  name: string;
  dims: number;
  size: number;
  /** mit VX ausgeliefert (`presets/LUTs`), nicht entfernbar */
  bundled: boolean;
}

export const lutsIpc = {
  import: (path: string) => invoke<LutEntry>("import_lut", { path }),
  list: () => invoke<LutEntry[]>("list_luts"),
  remove: (id: string) => invoke<null>("remove_lut", { id }),
  /** Binärdaten (f32), siehe `vx_core::lut::Lut::to_floats`. */
  read: (id: string) => invoke<ArrayBuffer>("read_lut", { id }),
};
