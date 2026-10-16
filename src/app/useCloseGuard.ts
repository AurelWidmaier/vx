import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect } from "react";
import { confirmDiscardChanges } from "../editor/project-actions";

/** Fragt beim Schließen des Fensters nach ungespeicherten Änderungen. */
export function useCloseGuard(): void {
  useEffect(() => {
    // Außerhalb von Tauri (z. B. Vite im Browser) gibt es kein Fenster-Objekt.
    if (!("__TAURI_INTERNALS__" in window)) return;
    const win = getCurrentWindow();
    const unlisten = win.onCloseRequested(async (event) => {
      event.preventDefault();
      if (await confirmDiscardChanges()) await win.destroy();
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);
}
