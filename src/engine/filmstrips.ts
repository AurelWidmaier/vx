import type { MediaAsset } from "@vx/shared-types";
import { convertFileSrc } from "@tauri-apps/api/core";
import { create } from "zustand";
import { mediaIpc, type FilmstripMeta } from "../ipc/media";
import { cacheKey } from "./thumbnails";

/**
 * Bildstreifen der Videoclips (Timeline). Erst die grobe Stufe (nur Keyframes, schnell), dann die
 * feine (genaue Zeitpunkte, Hintergrund). Das Sprite wird einmal dekodiert und dann nur noch
 * ausschnittweise gezeichnet. Nur Daten und Rechnen – gezeichnet wird in `ClipFilmstrip.tsx`.
 */
export interface Filmstrip {
  image: HTMLImageElement;
  meta: FilmstripMeta;
  detail: "coarse" | "fine";
}

type Entry = { state: "pending"; strip?: Filmstrip } | { state: "ready"; strip: Filmstrip };

export const useFilmstrips = create<{ byKey: Record<string, Entry> }>()(() => ({ byKey: {} }));

const setEntry = (key: string, entry: Entry | null) =>
  useFilmstrips.setState((s) => {
    const byKey = Object.fromEntries(Object.entries(s.byKey).filter(([k]) => k !== key));
    return { byKey: entry ? { ...byKey, [key]: entry } : byKey };
  });

/** Seitenverhältnis des angezeigten Bilds (nach Drehung). */
export function displayAspect(asset: MediaAsset): number {
  const v = asset.info.video;
  if (!v || v.width <= 0 || v.height <= 0) return 16 / 9;
  return v.rotation % 180 === 0 ? v.width / v.height : v.height / v.width;
}

async function loadImage(path: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = convertFileSrc(path);
  // Einmal dekodieren, bevor gezeichnet wird – sonst blockiert das erste drawImage.
  await image.decode();
  return image;
}

/** Fordert den Bildstreifen eines Videos an (einmal pro Sitzung): grob, danach fein. */
export function ensureFilmstrip(asset: MediaAsset): void {
  if (asset.kind !== "video" || !asset.info.video) return;
  const key = cacheKey(asset.fingerprint);
  if (useFilmstrips.getState().byKey[key]) return;
  setEntry(key, { state: "pending" });
  const transfer = asset.info.video.color.transfer;
  const request = async (detail: "coarse" | "fine"): Promise<Filmstrip> => {
    const file = await mediaIpc.requestFilmstrip(
      asset.path,
      key,
      asset.info.duration,
      transfer,
      displayAspect(asset),
      detail,
    );
    return { image: await loadImage(file.path), meta: file.meta, detail };
  };
  void (async () => {
    try {
      const coarse = await request("coarse");
      setEntry(key, { state: "pending", strip: coarse });
      setEntry(key, { state: "ready", strip: await request("fine") });
    } catch (err: unknown) {
      // Abgebrochen (Projektwechsel) → beim nächsten Bedarf erneut; sonst bleibt das Posterbild.
      const strip = useFilmstrips.getState().byKey[key]?.strip;
      if (String(err).includes("abgebrochen")) setEntry(key, null);
      else {
        console.warn(`Bildstreifen für ${asset.name} fehlgeschlagen`, err);
        if (strip) setEntry(key, { state: "ready", strip });
      }
    }
  })();
}

export function useFilmstrip(asset: MediaAsset | undefined): Filmstrip | undefined {
  return useFilmstrips((s) => (asset ? s.byKey[cacheKey(asset.fingerprint)]?.strip : undefined));
}

/** Eine Kachel im Bildband, in Gerätepixeln relativ zum gezeichneten Ausschnitt. */
export interface TilePlacement {
  /** Bildnummer im Sprite. */
  index: number;
  x: number;
  width: number;
}

export interface TileLayoutInput {
  meta: FilmstripMeta;
  /** Höhe des Bildbands (CSS-px) – bestimmt die Kachelbreite über das Seitenverhältnis. */
  bandHeight: number;
  /** Clip-Breite und sichtbarer Bereich (CSS-px ab linkem Clip-Rand). */
  clipWidth: number;
  visibleFrom: number;
  visibleTo: number;
  /** Quellzeit am linken Clip-Rand (s) und Quellzeit pro CSS-px (Tempo / Zoom). */
  sourceStart: number;
  secondsPerPx: number;
  dpr: number;
}

/**
 * Kacheln fester Breite ab dem linken Clip-Rand (Raster des ganzen Clips → beim Scrollen springt
 * nichts). Jede zeigt das Bild zur Quellzeit ihrer linken Kante. Kanten auf Gerätepixel gerundet,
 * so schließen die Kacheln lückenlos aneinander. Die letzte Kachel wird am Clip-Ende abgeschnitten
 * (`width` = Zeichenbreite bis dorthin), nie gestaucht. Liefert nur die sichtbaren Kacheln.
 */
export function layoutTiles(o: TileLayoutInput): {
  left: number;
  width: number;
  tiles: TilePlacement[];
} {
  const tileCss = (o.meta.tileWidth / o.meta.tileHeight) * o.bandHeight;
  const to = Math.min(o.visibleTo, o.clipWidth);
  const none = { left: 0, width: 0, tiles: [] };
  if (tileCss <= 0 || o.meta.count <= 0 || to <= o.visibleFrom) return none;
  const k0 = Math.max(0, Math.floor(o.visibleFrom / tileCss));
  const k1 = Math.ceil(to / tileCss);
  const left = Math.round(k0 * tileCss * o.dpr);
  const end = Math.round(o.clipWidth * o.dpr);
  const tiles: TilePlacement[] = [];
  for (let k = k0; k < k1; k++) {
    const x0 = Math.round(k * tileCss * o.dpr);
    const x1 = Math.round((k + 1) * tileCss * o.dpr);
    if (x0 >= end) break;
    const t = o.sourceStart + k * tileCss * o.secondsPerPx;
    const index = Math.min(o.meta.count - 1, Math.max(0, Math.round(t / o.meta.interval)));
    tiles.push({ index, x: x0 - left, width: x1 - x0 });
  }
  const last = tiles.at(-1);
  return last ? { left, width: Math.min(end - left, last.x + last.width), tiles } : none;
}
