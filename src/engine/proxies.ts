import type { MediaAsset } from "@vx/shared-types";
import { create } from "zustand";
import { i18n } from "../app/i18n";
import { mediaIpc } from "../ipc/media";
import { toast } from "../ui/toast-store";
import { cacheKey } from "./thumbnails";

/**
 * Proxys: leichte H.264-Arbeitskopien (in Rust erzeugt, siehe crates/vx-media/src/proxy.rs) für
 * Dateien, die die Vorschau nicht direkt abspielen kann. Nur für die Vorschau – der Export nimmt
 * immer das Original. Proxys sind bereits gedreht und SDR.
 */

/** Container, die der Vorschau-Demuxer (mp4box) liest. */
const PLAYABLE_CONTAINERS = ["mp4", "mov", "m4v"];
/** Codecs, die WebCodecs auf der Zielplattform decodiert (WebView2, geprüft). */
const PLAYABLE_CODECS = ["h264", "hevc", "vp9", "av1"];

/** Video mit Alphakanal: WebCodecs decodiert ihn nicht → immer Proxy „Farbe oben, Alpha unten“. */
export const hasAlpha = (asset: MediaAsset) =>
  asset.kind === "video" && asset.info.video?.alpha === true;

export function needsProxy(asset: MediaAsset): boolean {
  if (asset.kind !== "video" || !asset.info.video) return false;
  if (hasAlpha(asset)) return true;
  if (useProxies.getState().forced.includes(cacheKey(asset.fingerprint))) return true;
  const ext = asset.path.split(".").pop()?.toLowerCase() ?? "";
  return !PLAYABLE_CONTAINERS.includes(ext) || !PLAYABLE_CODECS.includes(asset.info.video.codec);
}

export type ProxyEntry =
  | { state: "pending"; progress: number }
  | { state: "ready"; path: string }
  | { state: "error"; message: string };

interface ProxyState {
  byKey: Record<string, ProxyEntry>;
  /** Medien, die eigentlich abspielbar wären, in der Vorschau aber scheiterten → Proxy erzwingen. */
  forced: string[];
}

export const useProxies = create<ProxyState>()(() => ({ byKey: {}, forced: [] }));

const setEntry = (key: string, entry: ProxyEntry | null) =>
  useProxies.setState((s) => {
    const byKey = Object.fromEntries(Object.entries(s.byKey).filter(([k]) => k !== key));
    return { byKey: entry ? { ...byKey, [key]: entry } : byKey };
  });

/** Fortschritt aus den `job-update`-Events (kind = "proxy", tag = Cache-Schlüssel). */
export function proxyProgress(key: string, progress: number): void {
  const entry = useProxies.getState().byKey[key];
  if (entry?.state === "pending") setEntry(key, { state: "pending", progress });
}

function request(asset: MediaAsset): void {
  const key = cacheKey(asset.fingerprint);
  if (useProxies.getState().byKey[key]) return;
  setEntry(key, { state: "pending", progress: 0 });
  // Hinweis nur, wenn wirklich erzeugt wird (aus dem Cache ist der Proxy sofort da).
  const hint = window.setTimeout(() => {
    toast({
      kind: "info",
      title: i18n.t("mediaPool.proxyToastTitle"),
      message: i18n.t("mediaPool.proxyToastMessage", { name: asset.name }),
      remindKey: "proxy-created",
    });
  }, 400);
  mediaIpc
    .requestProxy(
      asset.path,
      key,
      asset.info.duration,
      asset.info.video?.color.transfer ?? "bt709",
      hasAlpha(asset),
      asset.info.video?.codec ?? "",
    )
    .then(
      (path) => {
        window.clearTimeout(hint);
        setEntry(key, { state: "ready", path });
      },
      (err: unknown) =>
        // Abgebrochen (Projektwechsel) → bei Bedarf neu anfordern.
        setEntry(
          key,
          String(err).includes("abgebrochen") ? null : { state: "error", message: String(err) },
        ),
    );
}

/** Fordert für alle Medien, die einen brauchen, einen Proxy an (jeden nur einmal). */
export function ensureProxies(assets: MediaAsset[]): void {
  for (const a of assets) if (needsProxy(a)) request(a);
}

/** Vorschau konnte das Original nicht öffnen → Proxy erzwingen. */
export function forceProxy(asset: MediaAsset): void {
  const key = cacheKey(asset.fingerprint);
  if (!useProxies.getState().forced.includes(key)) {
    useProxies.setState((s) => ({ forced: [...s.forced, key] }));
  }
  request(asset);
}

/** Wartet, bis der Proxy fertig ist; liefert seinen Pfad (oder wirft bei Fehler). */
export function proxyPath(asset: MediaAsset): Promise<string> {
  const key = cacheKey(asset.fingerprint);
  request(asset);
  return new Promise((resolve, reject) => {
    const check = (entry: ProxyEntry | undefined) => {
      if (entry?.state === "ready") resolve(entry.path);
      else if (entry?.state === "error") reject(new Error(entry.message));
      else return false;
      return true;
    };
    if (check(useProxies.getState().byKey[key])) return;
    const unsubscribe = useProxies.subscribe((s) => {
      if (check(s.byKey[key])) unsubscribe();
    });
  });
}
