import { useEffect } from "react";
import { useEditor } from "../editor/store";
import { mediaIpc } from "../ipc/media";

/** Hält die Freigabeliste von `vxmedia://` synchron mit den Medien des offenen Projekts. */
export function useMediaAccess(): void {
  const media = useEditor((s) => s.project.media);
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    void mediaIpc.allowMediaPaths(Object.values(media).map((m) => m.path));
  }, [media]);
}
