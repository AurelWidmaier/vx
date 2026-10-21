import type { Clip, MediaAsset, ProjectFile } from "@vx/shared-types";
import type { EditCommand } from "../command";

/** Fügt Medien in den Medienpool ein. Mehrere Dateien = ein Undo-Schritt. */
export function importMedia(assets: MediaAsset[]): EditCommand {
  return {
    labelKey: "commands.importMedia",
    apply(draft) {
      for (const asset of assets) {
        draft.media[asset.id] = asset;
      }
    },
  };
}

/** IDs der Medien, die irgendwo in einer Sequenz als Clip oder als Titelbild verwendet werden. */
export function usedMediaIds(project: ProjectFile): Set<string> {
  const used = new Set<string>();
  for (const seq of Object.values(project.sequences)) {
    // Titelbild aus eigener Datei: darf nicht aus dem Pool verschwinden (Cover wäre ungültig).
    if (seq.cover?.kind === "image") used.add(seq.cover.mediaId);
    for (const track of seq.tracks) {
      for (const clip of track.clips as Clip[]) {
        if (clip.type === "media") used.add(clip.mediaId);
      }
    }
  }
  return used;
}

/**
 * Entfernt Medien aus dem Pool. Verwendete Medien bleiben erhalten – sonst hätten Clips keine
 * Quelle mehr. Die UI fragt vorher nach bzw. entfernt erst die Clips.
 */
export function removeMedia(ids: string[]): EditCommand {
  return {
    labelKey: "commands.removeMedia",
    apply(draft) {
      const used = usedMediaIds(draft);
      const remove = new Set(ids.filter((id) => !used.has(id) && id in draft.media));
      if (remove.size === 0) return;
      draft.media = Object.fromEntries(
        Object.entries(draft.media).filter(([id]) => !remove.has(id)),
      );
    },
  };
}
