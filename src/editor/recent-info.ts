import type { MediaAsset, ProjectFile } from "@vx/shared-types";
import { mediaIpc } from "../ipc/media";
import type { RecentInfo } from "../ipc/project";
import { cacheKey } from "../engine/thumbnails";
import { mainTrack, sequenceDuration } from "./commands/timeline";
import { presetForSize } from "./new-project";
import { FLICKS_PER_SECOND } from "./time";

/** Das Medium, dessen Posterbild die Projektkachel zeigt: erster Clip der Hauptspur (sonst erstes Bild/Video). */
export function coverMedia(project: ProjectFile): MediaAsset | undefined {
  const seq = project.sequences[project.rootSequenceId];
  const first = mainTrack(seq)?.clips.find((c) => c.type === "media");
  if (first?.type === "media") {
    const asset = project.media[first.mediaId] as MediaAsset | undefined;
    if (asset && asset.kind !== "audio") return asset;
  }
  return Object.values(project.media).find((m) => m.kind !== "audio");
}

/** Angaben für die Startseiten-Kachel ohne Vorschaubild (rein, testbar). */
export function recentBasics(project: ProjectFile): Omit<RecentInfo, "thumbnail"> {
  const seq = project.sequences[project.rootSequenceId];
  const { width, height } = seq.format;
  return {
    duration: sequenceDuration(seq) / FLICKS_PER_SECOND,
    mediaSize: Object.values(project.media).reduce((sum, m) => sum + m.fingerprint.size, 0),
    aspect: presetForSize(width, height) ?? `${width}×${height}`,
  };
}

/**
 * Kachel-Angaben inkl. Pfad des Vorschaubilds (aus dem Cache; höchstens 2 s warten, damit
 * Speichern nie an einem Bild hängt).
 */
export async function recentInfo(project: ProjectFile): Promise<RecentInfo> {
  const basics = recentBasics(project);
  // Eigenes Titelbild: dasselbe gerenderte Bild wie im Export (höchstens 4 s warten).
  if (project.sequences[project.rootSequenceId]?.cover) {
    const cover = await Promise.race([
      mediaIpc.renderCover(JSON.stringify(project)).catch(() => ""),
      new Promise<string>((resolve) => setTimeout(() => resolve(""), 4000)),
    ]);
    if (cover) return { ...basics, thumbnail: cover };
  }
  const asset = coverMedia(project);
  if (!asset) return basics;
  const thumbnail = await Promise.race([
    mediaIpc
      .requestThumbnail(
        asset.path,
        cacheKey(asset.fingerprint),
        asset.info.duration,
        asset.info.video?.color.transfer ?? "bt709",
      )
      .catch(() => undefined),
    new Promise<undefined>((resolve) => setTimeout(resolve, 2000)),
  ]);
  return thumbnail ? { ...basics, thumbnail } : basics;
}
