import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect } from "react";
import { importPaths } from "../editor/media-import";
import { useUi } from "./ui-store";

/**
 * Dateien aus dem Explorer ins Fenster ziehen → Import.
 * Tauri fängt Datei-Drops nativ ab (liefert echte Pfade). Dadurch ist HTML5-Drag&Drop im WebView
 * aus; interne Ziehvorgänge (Pool → Timeline) bauen wir deshalb mit Pointer-Events.
 */
export function useFileDrop(): void {
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const { setFileDragActive } = useUi.getState();
    const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
      const inEditor = useUi.getState().view === "editor";
      if (payload.type === "enter" || payload.type === "over") {
        setFileDragActive(inEditor);
      } else {
        setFileDragActive(false);
        if (payload.type === "drop" && inEditor) void importPaths(payload.paths);
      }
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);
}
