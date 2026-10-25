import { AdjustBrowser } from "./AdjustBrowser";
import { FilterBrowser } from "./FilterBrowser";
import { FxBrowser } from "./FxBrowser";
import { SfxBrowser } from "./SfxBrowser";
import { StickerBrowser } from "./StickerBrowser";
import { SubtitleBrowser } from "./SubtitleBrowser";
import { TextBrowser } from "./TextBrowser";
import { TransitionBrowser } from "./TransitionBrowser";
import type { MediaAsset } from "@vx/shared-types";
import {
  AudioLines,
  Blend,
  Captions,
  ChevronUp,
  CirclePlus,
  Film,
  Image,
  LoaderCircle,
  Plus,
  Palette,
  Search,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Type,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { insertMediaClip } from "../../editor/commands/timeline";
import { beginMediaDrag } from "../../editor/media-drag";
import { importDialog, useImport } from "../../editor/media-import";
import { useEditor } from "../../editor/store";
import { ensureProxies, needsProxy, useProxies } from "../../engine/proxies";
import { cacheKey, ensureThumbnails, useThumbnailUrl } from "../../engine/thumbnails";
import { ensureWaveforms } from "../../engine/waveforms";
import { formatDuration } from "../../ui/format";
import { ScrollRow } from "../../ui/ScrollRow";
import { startMarquee } from "../../ui/marquee";

// Vorläufig fest verdrahtet. Effekte/Übergänge/Filter kommen später aus den Effekt-Manifesten.
const CATEGORIES: { id: string; icon: LucideIcon; enabled: boolean }[] = [
  { id: "media", icon: Film, enabled: true },
  { id: "audio", icon: AudioLines, enabled: true },
  { id: "text", icon: Type, enabled: true },
  { id: "effects", icon: Sparkles, enabled: true },
  { id: "transitions", icon: Blend, enabled: true },
  { id: "filters", icon: Palette, enabled: true },
  { id: "adjust", icon: SlidersHorizontal, enabled: true },
  // Platzhalter (später): Sticker, Untertitel, Vorlagen
  { id: "stickers", icon: Smile, enabled: true },
  { id: "subtitles", icon: Captions, enabled: true },
];

const KIND_ICON = {
  video: Film,
  audio: AudioLines,
  image: Image,
  text: Type,
  sticker: Smile,
  motion: Sparkles,
} as const;

const HDR_TRANSFERS = ["smpte2084", "arib-std-b67"];

/** Kurze Hinweise an der Kachel: Alpha, HDR, 10-bit, VFR (relevant für Proxy und Farbe). */
function badges(m: MediaAsset): string[] {
  const v = m.info.video;
  if (!v) return [];
  if (m.kind === "image") return v.alpha === true ? ["Alpha"] : [];
  return [
    v.alpha === true ? "Alpha" : null,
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
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("media");
  const all = Object.values(media);
  const needle = query.trim().toLocaleLowerCase();
  const assets = needle ? all.filter((m) => m.name.toLocaleLowerCase().includes(needle)) : all;
  const empty = all.length === 0 && pending.length === 0;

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

  return (
    <div className={["media-pool", dragActive ? "is-drop-target" : ""].join(" ")}>
      <ScrollRow className="category-bar">
        {CATEGORIES.map(({ id, icon: Icon, enabled }) => (
          <button
            key={id}
            type="button"
            className={["category-bar__item", id === category ? "is-active" : ""].join(" ")}
            disabled={!enabled}
            title={enabled ? undefined : t("app.comingSoon")}
            onClick={() => setCategory(id)}
          >
            <Icon size={16} strokeWidth={1.75} />
            <span>{t(`mediaPool.categories.${id}`)}</span>
          </button>
        ))}
      </ScrollRow>

      {category === "filters" && <FilterBrowser />}
      {category === "transitions" && <TransitionBrowser />}
      {category === "text" && <TextBrowser />}
      {category === "effects" && <FxBrowser />}
      {category === "stickers" && <StickerBrowser />}
      {category === "audio" && <SfxBrowser />}
      {category === "subtitles" && <SubtitleBrowser />}
      {category === "adjust" && (
        <div className="media-pool__main">
          <nav className="media-nav" aria-label={t("mediaPool.categories.adjust")}>
            <span className="media-nav__item is-active">{t("colorPresets.yours")}</span>
          </nav>
          <AdjustBrowser />
        </div>
      )}
      <div className="media-pool__main" hidden={category !== "media"}>
        {/* Navigation links (Vorlage: Gruppen-Pille, Unterpunkte als Text, aktiver in Akzent) */}
        <nav className="media-nav" aria-label={t("mediaPool.categories.media")}>
          <span className="media-nav__group">
            {t("mediaPool.groupImported")}
            <ChevronUp size={12} strokeWidth={2} aria-hidden />
          </span>
          <span className="media-nav__item is-active">{t("mediaPool.navMedia")}</span>
        </nav>

        <div className="media-pool__content">
          {!empty && (
            <div className="media-pool__toolbar">
              <button
                type="button"
                className="media-pool__import"
                onClick={() => void importDialog()}
              >
                <CirclePlus size={14} strokeWidth={2} className="media-pool__import-icon" />
                {t("mediaPool.import")}
              </button>
              <label className="media-search">
                <Search size={12} strokeWidth={2} aria-hidden />
                <input
                  type="search"
                  value={query}
                  placeholder={t("mediaPool.search")}
                  aria-label={t("mediaPool.search")}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
            </div>
          )}

          {empty ? (
            <button type="button" className="drop-zone" onClick={() => void importDialog()}>
              <span className="drop-zone__title">
                <CirclePlus size={18} strokeWidth={2} className="media-pool__import-icon" />
                {t("mediaPool.import")}
              </span>
              <span className="drop-zone__hint">{t("mediaPool.importHint")}</span>
            </button>
          ) : (
            <>
              <span className="media-pool__heading">
                {t("mediaPool.all")} · {t("mediaPool.count", { count: assets.length })}
              </span>
              <div
                className="media-grid"
                tabIndex={0}
                onPointerDown={(e) => {
                  // Freie Fläche: Klick hebt die Auswahl auf, Ziehen zieht einen Auswahlrahmen
                  // (Strg/Umschalt: zur Auswahl hinzu).
                  if (e.button !== 0 || e.target !== e.currentTarget) return;
                  const additive = e.ctrlKey || e.metaKey || e.shiftKey;
                  const base = additive ? useUi.getState().selectedMedia : [];
                  startMarquee(e.nativeEvent, {
                    container: e.currentTarget,
                    itemSelector: "[data-media-id]",
                    idOf: (item) => item.dataset.mediaId,
                    onStart: () => useUi.getState().setSelectedClips([]),
                    onChange: (ids) => setSelected([...new Set([...base, ...ids])]),
                    onClick: () => !additive && setSelected([]),
                  });
                }}
              >
                {assets.map((m) => (
                  <MediaCard
                    key={m.id}
                    asset={m}
                    selected={selected.includes(m.id)}
                    onSelect={(e) => select(m.id, e)}
                  />
                ))}
                {!needle &&
                  pending.map((path) => (
                    <div key={path} className="media-card is-pending" title={path}>
                      <span className="media-card__thumb">
                        <LoaderCircle size={20} className="spin" />
                      </span>
                      <span className="media-card__name">{path.split(/[\\/]/).pop()}</span>
                    </div>
                  ))}
                {needle && assets.length === 0 && (
                  <p className="media-pool__no-results">{t("mediaPool.noResults", { query })}</p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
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
      data-media-id={asset.id}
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
