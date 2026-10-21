import { invoke } from "@tauri-apps/api/core";

/** Eintrag der Sticker-Liste (`src-tauri/src/stickers.rs`: Noto Emoji + emojibase). */
export interface StickerEntry {
  id: string;
  emoji: string;
  label: string;
  tags: string[];
  /** emojibase-Gruppe (0 Smileys … 9 Flaggen) */
  group: number;
}

export const stickersIpc = {
  catalog: () => invoke<StickerEntry[]>("sticker_catalog"),
  /** SVG-Datei (lädt bei Bedarf). */
  read: (id: string) => invoke<ArrayBuffer>("read_sticker", { id }),
};
