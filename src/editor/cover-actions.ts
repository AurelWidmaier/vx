import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { create } from "zustand";
import { i18n } from "../app/i18n";
import { mediaIpc } from "../ipc/media";
import { toast } from "../ui/toast-store";
import { setCover } from "./commands/cover";
import { importPaths } from "./media-import";
import { useEditor } from "./store";
import { useTransport } from "./transport";

const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff"];

/** Gerendertes Titelbild (Cache-Datei, gleiche Rechnung wie der Export) für Timeline und Kachel. */
interface CoverImage {
  /** Anzeige-URL (mit Zähler gegen den Bild-Cache des WebViews); `null` = kein Cover. */
  url: string | null;
  path: string | null;
  rendering: boolean;
}

export const useCoverImage = create<CoverImage>()(() => ({
  url: null,
  path: null,
  rendering: false,
}));

const hasCover = () => {
  const { project } = useEditor.getState();
  return project.sequences[project.rootSequenceId]?.cover !== undefined;
};

export const canSetCover = () => {
  const { project } = useEditor.getState();
  return (project.sequences[project.rootSequenceId]?.tracks ?? []).some((t) => t.clips.length > 0);
};
export const canRemoveCover = hasCover;

/** Cover = Bild am Abspielkopf (mit allen Effekten, wie im Export). */
export function coverFromPlayhead(): void {
  const { project, dispatch } = useEditor.getState();
  dispatch(
    setCover(project.rootSequenceId, { kind: "frame", t: useTransport.getState().playhead }),
  );
}

/** Cover aus einer Bilddatei: wird in den Medienpool importiert und als Titelbild gesetzt. */
export async function coverFromFile(): Promise<void> {
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: i18n.t("cover.filterImages"), extensions: IMAGE_EXTENSIONS }],
  });
  if (typeof selected !== "string") return;
  await importPaths([selected]);
  const { project, dispatch } = useEditor.getState();
  const norm = (p: string) => p.replaceAll("\\", "/").toLowerCase();
  const asset = Object.values(project.media).find((m) => norm(m.path) === norm(selected));
  if (!asset || asset.kind !== "image") {
    toast({ kind: "error", title: i18n.t("cover.notAnImage") });
    return;
  }
  dispatch(setCover(project.rootSequenceId, { kind: "image", mediaId: asset.id }));
}

export function removeCover(): void {
  const { project, dispatch } = useEditor.getState();
  dispatch(setCover(project.rootSequenceId, null));
}

let version = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let latest = 0;

/** Titelbild neu rendern (Ergebnis in `useCoverImage`). Liefert den Pfad bzw. `null`. */
export async function renderCover(): Promise<string | null> {
  if (!hasCover()) {
    useCoverImage.setState({ url: null, path: null, rendering: false });
    return null;
  }
  const request = ++latest;
  useCoverImage.setState({ rendering: true });
  try {
    const path = await mediaIpc.renderCover(JSON.stringify(useEditor.getState().project));
    // Nur die jüngste Anfrage zählt (Änderungen während des Renderns).
    if (request !== latest) return path || null;
    useCoverImage.setState({
      url: path ? `${convertFileSrc(path)}?v=${++version}` : null,
      path: path || null,
      rendering: false,
    });
    return path || null;
  } catch {
    if (request === latest) useCoverImage.setState({ rendering: false });
    return null;
  }
}

/**
 * Titelbild nach Änderungen am Projekt neu rendern (gebündelt, 800 ms nach der letzten Änderung) –
 * das Cover zeigt den Inhalt mit allen Effekten, also ändert es sich mit dem Schnitt.
 */
export function watchCover(): () => void {
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void renderCover(), 800);
  };
  schedule();
  return useEditor.subscribe((state, prev) => {
    if (state.project !== prev.project) schedule();
  });
}
