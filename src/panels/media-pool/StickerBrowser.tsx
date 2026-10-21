import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { applySticker } from "../../editor/sticker-actions";
import { loadStickerCatalog, stickerThumbUrl, useStickers } from "../../engine/stickers";

/** emojibase-Gruppen in Anzeige-Reihenfolge (2 = Hautfarben-Bausteine fehlt bewusst). */
const GROUPS = [0, 1, 3, 4, 5, 6, 7, 8, 9];
/** Höchstens so viele Kacheln auf einmal (die Liste hat ~1900 Emojis). */
const MAX_TILES = 400;

/**
 * Asset-Browser → Sticker: Emojis (Noto Emoji) nach Gruppen, Suche über deutsche Namen und
 * Begriffe (emojibase). Klick: Sticker-Clip am Abspielkopf bzw. Motiv des gewählten Stickers
 * tauschen. Die Kacheln laden die SVGs direkt vom CDN; für Player und Export holt Rust die Datei.
 */
export function StickerBrowser() {
  const { t } = useTranslation();
  const list = useStickers((s) => s.list);
  const status = useStickers((s) => s.catalog);
  const [group, setGroup] = useState(0);
  const [query, setQuery] = useState("");
  useEffect(() => loadStickerCatalog(), []);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hits = q
      ? list.filter(
          (e) =>
            e.label.toLowerCase().includes(q) || e.tags.some((x) => x.toLowerCase().includes(q)),
        )
      : list.filter((e) => e.group === group);
    return hits.slice(0, MAX_TILES);
  }, [list, group, query]);
  return (
    <div className="media-pool__main">
      <nav className="media-nav" aria-label={t("mediaPool.categories.stickers")}>
        {GROUPS.map((g) => (
          <button
            key={g}
            type="button"
            className={["media-nav__item", g === group && !query ? "is-active" : ""]
              .join(" ")
              .trim()}
            onClick={() => {
              setGroup(g);
              setQuery("");
            }}
          >
            {t(`stickers.group.${g}`)}
          </button>
        ))}
      </nav>
      <div className="media-pool__content">
        <div className="media-pool__toolbar">
          <label className="media-search">
            <Search size={12} strokeWidth={2} aria-hidden />
            <input
              type="search"
              value={query}
              placeholder={t("stickers.search")}
              aria-label={t("stickers.search")}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        {status === "loading" && <p className="media-pool__no-results">{t("stickers.loading")}</p>}
        {status === "error" && <p className="media-pool__no-results">{t("stickers.offline")}</p>}
        <div className="sticker-grid">
          {shown.map((e) => (
            <button
              key={e.id}
              type="button"
              className="sticker-tile"
              title={e.label}
              onClick={() => applySticker(e.id)}
            >
              <img src={stickerThumbUrl(e)} alt={e.label} loading="lazy" draggable={false} />
            </button>
          ))}
        </div>
        <p className="transition-source">Noto Emoji (Google, Apache-2.0) · emojibase (MIT)</p>
      </div>
    </div>
  );
}
