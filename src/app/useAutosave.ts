import { useEffect } from "react";
import { startAutosave } from "../editor/autosave";

/** Startet den Autosave (nur in der App; im reinen Browser fehlt das Rust-Backend). */
export function useAutosave(): void {
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    return startAutosave();
  }, []);
}
