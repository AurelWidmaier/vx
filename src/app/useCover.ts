import { useEffect } from "react";
import { watchCover } from "../editor/cover-actions";

/** Hält das gerenderte Titelbild aktuell (nur in der App; im Browser fehlt das Rust-Backend). */
export function useCover(): void {
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    return watchCover();
  }, []);
}
