import { useEffect } from "react";
import { useEditor } from "../editor/store";
import { useProxies } from "../engine/proxies";
import { mediaIpc } from "../ipc/media";

/** Hält die Freigabeliste von `vxmedia://` synchron mit den Medien des offenen Projekts. */
export function useMediaAccess(): void {
  const media = useEditor((s) => s.project.media);
  const proxies = useProxies((s) => s.byKey);
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const proxyPaths = Object.values(proxies).flatMap((p) => (p.state === "ready" ? [p.path] : []));
    void mediaIpc.allowMediaPaths([...Object.values(media).map((m) => m.path), ...proxyPaths]);
  }, [media, proxies]);
}
