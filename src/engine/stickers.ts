import { create } from "zustand";
import { stickersIpc, type StickerEntry } from "../ipc/stickers";
import { coreIfLoaded, loadCore } from "./core";

/** Noto Emoji (Apache-2.0), gleiche Version wie `src-tauri/src/stickers.rs`. */
const NOTO = "https://cdn.jsdelivr.net/gh/googlefonts/noto-emoji@v2.051";

interface StickerState {
  list: StickerEntry[];
  catalog: "idle" | "loading" | "ready" | "error";
  /** Erhöht sich, sobald eine SVG-Datei registriert ist (Vorschau zeichnet dann neu). */
  loaded: number;
}

export const useStickers = create<StickerState>()(() => ({
  list: [],
  catalog: "idle",
  loaded: 0,
}));

const hasTauri = () => "__TAURI_INTERNALS__" in window;

export function loadStickerCatalog(): void {
  if (useStickers.getState().catalog !== "idle" || !hasTauri()) return;
  useStickers.setState({ catalog: "loading" });
  stickersIpc
    .catalog()
    .then((list) => useStickers.setState({ list, catalog: "ready" }))
    .catch((err: unknown) => {
      console.warn("Sticker-Liste nicht verfügbar", err);
      useStickers.setState({ catalog: "error" });
    });
}

/**
 * Bild einer Kachel im Browser: direkt vom CDN (der Browser hält es im Cache). Flaggen liegen
 * bei Noto in einem eigenen Ordner.
 */
export function stickerThumbUrl(entry: StickerEntry): string {
  return entry.group === 9
    ? `${NOTO}/third_party/region-flags/waved-svg/emoji_u${entry.id}.svg`
    : `${NOTO}/svg/emoji_u${entry.id}.svg`;
}

/** Emoji-Zeichen zu einer Dateikennung („1f468_200d_1f469“). */
export function stickerChar(id: string): string {
  try {
    return String.fromCodePoint(...id.split("_").map((h) => parseInt(h, 16)));
  } catch {
    return "";
  }
}

const pending = new Map<string, Promise<void>>();

/** SVG für die Vorschau bereitstellen (über Rust laden, im WASM-Rasterer registrieren). */
export function ensureSticker(id: string): Promise<void> {
  const core = coreIfLoaded();
  if (core?.stickerHas(id) || !hasTauri()) return Promise.resolve();
  let p = pending.get(id);
  if (!p) {
    p = (async () => {
      const c = core ?? (await loadCore());
      c.stickerAdd(id, new Uint8Array(await stickersIpc.read(id)));
      useStickers.setState((s) => ({ loaded: s.loaded + 1 }));
    })().catch((err: unknown) => {
      console.warn(`Sticker ${id} nicht verfügbar`, err);
    });
    pending.set(id, p);
  }
  return p;
}
