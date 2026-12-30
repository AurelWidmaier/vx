import type { Sequence, TrackKind } from "@vx/shared-types";
import { mainTrack } from "./commands/timeline";

/** Sichtbare Spurfläche in Bildschirm-Pixeln, von oben nach unten. */
export interface LaneRect {
  id: string;
  kind: string;
  top: number;
  bottom: number;
}

/** Ziel beim Ziehen: vorhandene Spur oder eine neue an `newTrackAt` (Index in `sequence.tracks`). */
export interface TrackHit {
  trackId: string | null;
  newTrackAt?: number;
  /** Lage der Einfügelinie (Bildschirm-y) bei einer neuen Spur. */
  lineY?: number;
}

/** Randzone einer Spur, in der eine neue Spur dazwischen entsteht. */
const INSERT_PX = 7;
/** Halbe Fuge zwischen zwei Spuren (theme.css `--lane-gap`): gehört zur nächstliegenden Spur. */
const HALF_GAP = 2;

/**
 * Spur unter der Mausposition `y` für einen Clip der Art `kind`. In der Mitte einer Spur gilt sie
 * selbst, an ihrem Rand bzw. über/unter allen Spuren entsteht eine neue. `null` = dort ist nichts
 * Passendes (z. B. Video über den Tonspuren).
 */
export function hitTracks(
  y: number,
  kind: TrackKind,
  lanes: readonly LaneRect[],
  seq: Sequence,
): TrackHit | null {
  const own = lanes.filter((l) => l.kind === kind);
  const indexOf = (id: string) => seq.tracks.findIndex((t) => t.id === id);
  const video = kind === "video";
  const first = own.at(0);
  const last = own.at(-1);
  if (!first || !last) {
    // Noch keine sichtbare Tonspur: unter allen Videospuren.
    const bottom = lanes.at(-1)?.bottom ?? 0;
    return !video && y > bottom
      ? { trackId: null, newTrackAt: seq.tracks.length, lineY: bottom + HALF_GAP }
      : null;
  }
  // Video wird von oben (höchste Ebene) nach unten gezeichnet, Ton in Listenreihenfolge.
  const above = (l: LaneRect): TrackHit => ({
    trackId: null,
    newTrackAt: indexOf(l.id) + (video ? 1 : 0),
    lineY: l.top - HALF_GAP,
  });
  const below = (l: LaneRect): TrackHit => ({
    trackId: null,
    newTrackAt: indexOf(l.id) + (video ? 0 : 1),
    lineY: l.bottom + HALF_GAP,
  });
  if (y < first.top - HALF_GAP) return video ? above(first) : null;
  if (y > last.bottom + HALF_GAP) return video ? null : below(last);
  const lane = own.find((l) => y >= l.top - HALF_GAP && y <= l.bottom + HALF_GAP);
  if (!lane) return null;
  const edge = Math.min(INSERT_PX, (lane.bottom - lane.top) / 4);
  if (y < lane.top + edge) return above(lane);
  // Unter der Hauptspur liegt nie eine Videospur.
  if (y > lane.bottom - edge && lane.id !== mainTrack(seq)?.id) return below(lane);
  return { trackId: lane.id };
}

/** Lage aller gezeichneten Spuren (Attribute `data-track-id`/`data-track-kind` der Timeline). */
export function laneRects(root: ParentNode = document): LaneRect[] {
  return [...root.querySelectorAll<HTMLElement>("[data-track-kind]")].map((el) => {
    const r = el.getBoundingClientRect();
    return {
      id: el.dataset.trackId ?? "",
      kind: el.dataset.trackKind ?? "",
      top: r.top,
      bottom: r.bottom,
    };
  });
}
