import type { MediaAsset } from "@vx/shared-types";
import {
  AudioLines,
  Blend,
  Film,
  Image,
  LoaderCircle,
  Plus,
  Palette,
  SlidersHorizontal,
  Sparkles,
  Type,
  Upload,
  type LucideIcon,
} from "lucide-react";
import { useEffect, type KeyboardEvent, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { removeMedia, usedMediaIds } from "../../editor/commands/media";
import { insertMediaClip } from "../../editor/commands/timeline";
import { beginMediaDrag } from "../../editor/media-drag";
import { importDialog, useImport } from "../../editor/media-import";
import { useEditor } from "../../editor/store";
import { ensureProxies, needsProxy, useProxies } from "../../engine/proxies";
import { cacheKey, ensureThumbnails, useThumbnailUrl } from "../../engine/thumbnails";
import { ensureWaveforms } from "../../engine/waveforms";
import { formatDuration } from "../../ui/format";

// Vorläufig fest verdrahtet. Effekte/Übergänge/Filter kommen später aus den Effekt-Manifesten.
const CATEGORIES: { id: string; icon: LucideIcon; enabled: boolean }[] = [
  { id: "media", icon: Film, enabled: true },
  { id: "audio", icon: AudioLines, enabled: false },
  { id: "text", icon: Type, enabled: false },
  { id: "effects", icon: Sparkles, enabled: false },
  { id: "transitions", icon: Blend, enabled: false },
  { id: "filters", icon: Palette, enabled: false },
  { id: "adjust", icon: SlidersHorizontal, enabled: false },
];

const KIND_ICON = { video: Film, audio: AudioLines, image: Image } as const;

const HDR_TRANSFERS = ["smpte2084", "arib-std-b67"];

/** Kurze Hinweise an der Kachel: HDR, 10-bit, VFR (relevant für Proxy und Farbe). */
function badges(m: MediaAsset): string[] {
  const v = m.info.video;
  if (!v || m.kind === "image") return [];
  return [
    HDR_TRANSFERS.includes(v.color.transfer) ? "HDR" : null,
    v.bitDepth > 8 ? `${v.bitDepth}-bit` : null,
    v.vfr ? "VFR" : null,
  ].filter((b): b is string => b !== null);
}

export function MediaPoolPanel() {
  const { t } = useTranslation();
  const media = useEditor((s) => s.project.media);
  const pending = useImport((s) => s.pending);
  const selected = useUi((s) => s.selectedMedia);
  const setSelected = useUi((s) => s.setSelectedMedia);
  const dragActive = useUi((s) => s.fileDragActive);
  const assets = Object.values(media);
  const empty = assets.length === 0 && pending.length === 0;

  // Vorschaubilder im Hintergrund anfordern, sobald Medien da sind (Import oder Projekt öffnen).
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    ensureThumbnails(Object.values(media));
    ensureProxies(Object.values(media));
    ensureWaveforms(Object.values(media));
  }, [media]);

  const select = (id: string, e: MouseEvent) => {
    useUi.getState().setSelectedClips([]);
    if (e.ctrlKey || e.metaKey) {
      setSelected(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);
    } else {
      setSelected([id]);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Auswahl frisch aus dem Store lesen, nicht aus dem (evtl. noch alten) Render-Stand.
    const current = useUi.getState().selectedMedia;
    if ((e.key === "Delete" || e.key === "Backspace") && current.length > 0) {
      e.preventDefault();
      const { project, dispatch } = useEditor.getState();
      const used = usedMediaIds(project);
      dispatch(removeMedia(current.filter((id) => !used.has(id))));
      setSelected(current.filter((id) => used.has(id)));
    } else if (e.key === "a" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      setSelected(assets.map((m) => m.id));
    }
  };

  return (
    <div className={["media-pool", dragActive ? "is-drop-target" : ""].join(" ")}>
      <nav className="category-bar">
        {CATEGORIES.map(({ id, icon: Icon, enabled }) => (
          <button
            key={id}
            type="button"
            className={["category-bar__item", id === "media" ? "is-active" : ""].join(" ")}
            disabled={!enabled}
            title={enabled ? undefined : t("app.comingSoon")}
          >
            <Icon size={18} strokeWidth={1.75} />
            <span>{t(`mediaPool.categories.${id}`)}</span>
          </button>
        ))}
      </nav>

      {empty ? (
        <div className="drop-zone">
          <button
            type="button"
            className="button button--primary"
            onClick={() => void importDialog()}
          >
            <Upload size={14} strokeWidth={2} />
            {t("mediaPool.import")}
          </button>
          <p className="drop-zone__hint">{t("mediaPool.dropHint")}</p>
        </div>
      ) : (
        <>
          <div className="media-pool__toolbar">
            <button
              type="button"
              className="button button--secondary"
              onClick={() => void importDialog()}
            >
              <Upload size={14} strokeWidth={2} />
              {t("mediaPool.import")}
            </button>
            <span className="media-pool__count">
              {t("mediaPool.count", { count: assets.length })}
            </span>
          </div>
          <div
            className="media-grid"
            tabIndex={0}
            onKeyDown={onKeyDown}
            onClick={(e) => e.target === e.currentTarget && setSelected([])}
          >
            {assets.map((m) => (
              <MediaCard
                key={m.id}
                asset={m}
                selected={selected.includes(m.id)}
                onSelect={(e) => select(m.id, e)}
              />
            ))}
            {pending.map((path) => (
              <div key={path} className="media-card is-pending" title={path}>
                <span className="media-card__thumb">
                  <LoaderCircle size={20} className="spin" />
                </span>
                <span className="media-card__name">{path.split(/[\\/]/).pop()}</span>
              </div>
            ))}
          </div>
        </>
      )}
      {dragActive && <div className="drop-overlay">{t("mediaPool.dropRelease")}</div>}
    </div>
  );
}

function MediaCard({
  asset,
  selected,
  onSelect,
}: {
  asset: MediaAsset;
  selected: boolean;
  onSelect: (e: MouseEvent) => void;
}) {
  const { t } = useTranslation();
  const Icon = KIND_ICON[asset.kind];
  const thumb = useThumbnailUrl(asset);
  const proxy = useProxies((s) => s.byKey[cacheKey(asset.fingerprint)]);
  const proxyBadge = !proxy
    ? needsProxy(asset)
      ? "PROXY …"
      : null
    : proxy.state === "pending"
      ? `PROXY ${Math.round(proxy.progress * 100)} %`
      : proxy.state === "ready"
        ? "PROXY"
        : t("mediaPool.proxyFailed");
  // „+“ hängt ans Ende der Hauptspur an (wie in CapCut).
  const append = (e: MouseEvent) => {
    e.stopPropagation();
    const { project, dispatch } = useEditor.getState();
    dispatch(
      insertMediaClip({
        sequenceId: project.rootSequenceId,
        mediaId: asset.id,
        trackId: null,
        at: Infinity,
        magnetic: useUi.getState().magnetic,
      }),
    );
  };
  return (
    <div
      role="button"
      tabIndex={-1}
      className={["media-card", selected ? "is-selected" : ""].join(" ")}
      onClick={onSelect}
      onPointerDown={(e) => beginMediaDrag(asset.id, e.nativeEvent)}
      title={asset.path}
    >
      <span className="media-card__thumb">
        {thumb ? (
          <img src={thumb} alt="" draggable={false} />
        ) : (
          <Icon size={22} strokeWidth={1.5} />
        )}
        {asset.kind !== "image" && (
          <span className="media-card__duration">{formatDuration(asset.info.duration)}</span>
        )}
        <span className="media-card__badges">
          {badges(asset).map((b) => (
            <span key={b} className="media-card__badge">
              {b}
            </span>
          ))}
          {proxyBadge && (
            <span
              className="media-card__badge media-card__badge--proxy"
              title={proxy?.state === "error" ? proxy.message : t("mediaPool.proxyHint")}
            >
              {proxyBadge}
            </span>
          )}
        </span>
      </span>
      <span className="media-card__name">{asset.name}</span>
      <button
        type="button"
        className="media-card__add"
        title={t("mediaPool.addToTimeline")}
        aria-label={t("mediaPool.addToTimeline")}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={append}
      >
        <Plus size={14} strokeWidth={2.5} />
      </button>
    </div>
  );
}
