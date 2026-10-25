import type { MediaAsset, Sequence } from "@vx/shared-types";
import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { useUi } from "../app/ui-store";
import { loadCore } from "../engine/core";
import type { EditCommand } from "./command";
import { setClipParams } from "./commands/params";
import { insertMediaClip } from "./commands/timeline";
import { newId } from "./new-project";
import { FLICKS_PER_SECOND, snapToFrame } from "./time";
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
  /** Deutscher Name der eigenen Sounds (`label` ist dann englisch). */
  labelDe?: string;
  /** Anteil der Länge, der auf dem Ereignis liegen soll (Whoosh 0,55); fehlt = Anfang. */
  peak?: number;
}

/** Eigene, synthetische Sounds (`vx_core::sfx`) haben dieses Präfix. */
export const VX_SFX_PREFIX = "vx.";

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
  fetchSfxCatalog()
    .then((c) => useSfx.setState({ sounds: c.sounds, categories: c.categories, status: "ready" }))
    .catch((err: unknown) => {
      console.warn("Soundliste nicht verfügbar", err);
      useSfx.setState({ status: "error" });
    });
}

let audio: HTMLAudioElement | null = null;
let synthCtx: AudioContext | null = null;
let synthNode: AudioBufferSourceNode | null = null;

function stopPreview(): void {
  audio?.pause();
  synthNode?.stop();
  synthNode = null;
}

/** Eigener Sound: dieselben Samples wie die WAV-Datei, direkt aus vx-core (WASM). */
async function playSynth(entry: SfxEntry): Promise<void> {
  const core = await loadCore();
  const samples = core.sfxSynth(entry.id.slice(VX_SFX_PREFIX.length));
  if (samples.length === 0) throw new Error(`unbekannter Sound ${entry.id}`);
  synthCtx ??= new AudioContext();
  const buffer = synthCtx.createBuffer(1, samples.length, 48_000);
  buffer.copyToChannel(new Float32Array(samples), 0);
  const node = synthCtx.createBufferSource();
  node.buffer = buffer;
  node.connect(synthCtx.destination);
  node.onended = () => {
    if (synthNode === node) useSfx.setState({ playing: null });
  };
  synthNode = node;
  node.start();
}

/** Vorhören: Kenney direkt vom CDN, eigene aus WASM (zweiter Klick auf denselben Sound hält an). */
export function toggleSfxPreview(entry: SfxEntry): void {
  audio ??= new Audio();
  const same = useSfx.getState().playing === entry.id;
  stopPreview();
  if (same) {
    useSfx.setState({ playing: null });
    return;
  }
  if (entry.id.startsWith(VX_SFX_PREFIX)) {
    useSfx.setState({ playing: entry.id });
    void playSynth(entry).catch(() => useSfx.setState({ playing: null }));
    return;
  }
  audio.src = `${CONTENT}/${entry.file}`;
  audio.onended = () => useSfx.setState({ playing: null });
  void audio.play().catch(() => useSfx.setState({ playing: null }));
  useSfx.setState({ playing: entry.id });
}

/** Soundliste (Rust: eigene „VX“-Sounds immer, Kenney aus dem Netz bzw. der Kopie). */
export function fetchSfxCatalog(): Promise<{
  categories: SfxState["categories"];
  sounds: SfxEntry[];
}> {
  return invoke("sfx_catalog");
}

/**
 * Sound als Medium: Rust lädt bzw. erzeugt die Datei im App-Ordner, dann wird sie wie jede Datei
 * importiert (Medienpool; schon vorhanden → dasselbe Medium).
 */
export async function sfxMedia(id: string, opts: { quiet?: boolean } = {}): Promise<MediaAsset> {
  const path = await invoke<string>("ensure_sfx", { id });
  await importPaths([path], opts);
  const asset = Object.values(useEditor.getState().project.media).find(
    (m) => m.path.toLowerCase() === path.toLowerCase(),
  );
  if (!asset) throw new Error(`Sound ${id} ließ sich nicht importieren`);
  return asset;
}

/**
 * Sound am Abspielkopf einfügen: Rust lädt die Datei in den App-Ordner, dann wird sie wie jede
 * Datei importiert (Medienpool) und als Tonclip auf eine freie Tonspur gelegt.
 */
export async function addSfx(entry: SfxEntry): Promise<void> {
  useSfx.setState((s) => ({ adding: [...s.adding, entry.id] }));
  try {
    const asset = await sfxMedia(entry.id);
    const { project, dispatch } = useEditor.getState();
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

/** Sound-Name („whoosh“) oder Kennung („vx.whoosh“, Kenney-Kennung) → Kennung. */
export function sfxId(name: string): string {
  return name.includes(".") || name.includes("-") ? name : `${VX_SFX_PREFIX}${name}`;
}

/**
 * Befehle, die einen Sound zum Ereignis `at` (Sekunden auf der Timeline) auf eine freie Tonspur legen –
 * wie im Film-Mix: Whoosh/Riser so, dass ihr lautester Punkt (`peak`) auf dem Ereignis liegt; was vor
 * dem Timeline-Anfang läge, wird vorne gekürzt. `gainDb` ≠ 0 setzt die Lautstärke des Clips.
 */
export function sfxClipCommands(
  seq: Sequence,
  entry: SfxEntry,
  asset: MediaAsset,
  at: number,
  gainDb = 0,
): { commands: EditCommand[]; clipId: string } {
  const length = asset.info.duration;
  const start = at * FLICKS_PER_SECOND - (entry.peak ?? 0) * length;
  const cut = Math.max(0, -start);
  const clipId = newId("c");
  const commands = [
    insertMediaClip({
      sequenceId: seq.id,
      mediaId: asset.id,
      trackId: null,
      at: Math.max(0, snapToFrame(Math.round(start), seq.format.frameRate)),
      magnetic: false,
      ids: { audio: clipId },
      ...(cut > 0 ? { sourceIn: Math.round(cut), duration: length - Math.round(cut) } : {}),
    }),
  ];
  if (gainDb !== 0) {
    commands.push(
      setClipParams(seq.id, clipId, "core.volume", { gainDb: Math.min(Math.max(gainDb, -60), 24) }),
    );
  }
  return { commands, clipId };
}
