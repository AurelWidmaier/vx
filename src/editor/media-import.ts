import type { MediaAsset } from "@vx/shared-types";
import { message, open } from "@tauri-apps/plugin-dialog";
import { create } from "zustand";
import { i18n } from "../app/i18n";
import { mediaIpc } from "../ipc/media";
import { importMedia } from "./commands/media";
import { newId } from "./new-project";
import { useEditor } from "./store";

/** Endungen, die der Import-Dialog standardmäßig anbietet. Alles andere über „Alle Dateien“. */
export const MEDIA_EXTENSIONS = [
  ..."mp4 mov m4v mkv webm avi mts m2ts mxf".split(" "),
  ..."mp3 wav m4a aac flac ogg opus".split(" "),
  ..."jpg jpeg png webp heic bmp tif tiff".split(" "),
];

/** Wie viele Dateien gleichzeitig analysiert werden (je ein ffprobe-Prozess). */
const PARALLEL = 4;

/** Dateien, die gerade analysiert werden – für Platzhalter im Medienpool. Kein Projektzustand. */
interface ImportState {
  pending: string[];
  setPending(update: (paths: string[]) => string[]): void;
}

export const useImport = create<ImportState>()((set) => ({
  pending: [],
  setPending: (update) => set((s) => ({ pending: update(s.pending) })),
}));

const samePath = (a: string, b: string) =>
  a.replaceAll("\\", "/").toLowerCase() === b.replaceAll("\\", "/").toLowerCase();

export async function importDialog(): Promise<void> {
  const selected = await open({
    multiple: true,
    directory: false,
    filters: [
      { name: i18n.t("mediaPool.filterMedia"), extensions: MEDIA_EXTENSIONS },
      { name: i18n.t("mediaPool.filterAll"), extensions: ["*"] },
    ],
  });
  if (selected) await importPaths(Array.isArray(selected) ? selected : [selected]);
}

/**
 * Analysiert die Dateien (ffprobe in Rust, parallel) und legt sie mit EINEM Befehl in den Pool.
 * Bereits importierte Pfade werden übersprungen; nicht lesbare Dateien gesammelt gemeldet.
 */
export async function importPaths(paths: string[]): Promise<void> {
  const existing = Object.values(useEditor.getState().project.media);
  const todo = paths.filter(
    (p, i) =>
      !existing.some((m) => samePath(m.path, p)) && paths.findIndex((q) => samePath(q, p)) === i,
  );
  if (todo.length === 0) return;

  const { setPending } = useImport.getState();
  setPending((p) => [...p, ...todo]);

  const assets: MediaAsset[] = [];
  const failures: string[] = [];
  const queue = [...todo];
  const worker = async () => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      try {
        const m = await mediaIpc.inspect(path);
        assets.push({
          id: newId("m"),
          kind: m.kind,
          name: m.name,
          path,
          fingerprint: m.fingerprint,
          info: m.info,
        });
      } catch (err) {
        failures.push(`${path.split(/[\\/]/).pop() ?? path}: ${String(err)}`);
      } finally {
        setPending((p) => p.filter((q) => q !== path));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, todo.length) }, worker));

  if (assets.length > 0) {
    // Reihenfolge wie ausgewählt, unabhängig davon, welche Analyse zuerst fertig war.
    assets.sort((a, b) => todo.indexOf(a.path) - todo.indexOf(b.path));
    useEditor.getState().dispatch(importMedia(assets));
  }
  if (failures.length > 0) {
    await message(failures.join("\n\n"), {
      title: i18n.t("mediaPool.importFailed", { count: failures.length }),
      kind: "warning",
    });
  }
}
