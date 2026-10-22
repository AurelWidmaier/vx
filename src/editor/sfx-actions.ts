import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { useUi } from "../app/ui-store";
import { insertMediaClip } from "./commands/timeline";
import { importPaths } from "./media-import";
import { useEditor } from "./store";
import { useTransport } from "./transport";

/** Inhalte-Repo (gleicher Tag wie `src-tauri/src/sfx.rs`). */
const CONTENT = "https://cdn.jsdelivr.net/gh/AurelWidmaier/vx-content@v1";

export interface SfxEntry {
  id: string;
  file: string;
  label: string;
  category: string;
  duration: number;
  source: string;
  license: string;
}

interface SfxState {
  sounds: SfxEntry[];
  categories: Record<string, { de: string; en: string }>;
  status: "idle" | "loading" | "ready" | "error";
  /** Gerade vorgehörter Sound. */
  playing: string | null;
  /** Sounds, die gerade geladen und eingefügt werden. */
  adding: string[];
}

export const useSfx = create<SfxState>()(() => ({
  sounds: [],
  categories: {},
  status: "idle",
  playing: null,
  adding: [],
}));

export function loadSfxCatalog(): void {
  if (useSfx.getState().status !== "idle" || !("__TAURI_INTERNALS__" in window)) return;
  useSfx.setState({ status: "loading" });
  invoke<{ categories: SfxState["categories"]; sounds: SfxEntry[] }>("sfx_catalog")
    .then((c) => useSfx.setState({ sounds: c.sounds, categories: c.categories, status: "ready" }))
    .catch((err: unknown) => {
      console.warn("Soundliste nicht verfügbar", err);
      useSfx.setState({ status: "error" });
    });
}

let audio: HTMLAudioElement | null = null;

/** Vorhören direkt vom CDN (zweiter Klick auf denselben Sound hält an). */
export function toggleSfxPreview(entry: SfxEntry): void {
  audio ??= new Audio();
  const same = useSfx.getState().playing === entry.id;
  audio.pause();
  if (same) {
    useSfx.setState({ playing: null });
    return;
  }
  audio.src = `${CONTENT}/${entry.file}`;
  audio.onended = () => useSfx.setState({ playing: null });
  void audio.play().catch(() => useSfx.setState({ playing: null }));
  useSfx.setState({ playing: entry.id });
}

/**
 * Sound am Abspielkopf einfügen: Rust lädt die Datei in den App-Ordner, dann wird sie wie jede
 * Datei importiert (Medienpool) und als Tonclip auf eine freie Tonspur gelegt.
 */
export async function addSfx(entry: SfxEntry): Promise<void> {
  useSfx.setState((s) => ({ adding: [...s.adding, entry.id] }));
  try {
    const path = await invoke<string>("ensure_sfx", { id: entry.id });
    await importPaths([path]);
    const { project, dispatch } = useEditor.getState();
    const asset = Object.values(project.media).find(
      (m) => m.path.toLowerCase() === path.toLowerCase(),
    );
    if (!asset) return;
    dispatch(
      insertMediaClip({
        sequenceId: project.rootSequenceId,
        mediaId: asset.id,
        trackId: null,
        at: useTransport.getState().playhead,
        magnetic: false,
      }),
    );
    useUi.getState().setSelectedClips([]);
  } catch (err) {
    console.warn(`Sound ${entry.id} nicht verfügbar`, err);
  } finally {
    useSfx.setState((s) => ({ adding: s.adding.filter((a) => a !== entry.id) }));
  }
}
