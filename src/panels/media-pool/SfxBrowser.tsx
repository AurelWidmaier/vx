import { Loader2, Pause, Play, Plus, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  addSfx,
  loadSfxCatalog,
  toggleSfxPreview,
  useSfx,
  type SfxEntry,
} from "../../editor/sfx-actions";

/** Eigene Sounds („VX“) zuerst, dann die übrigen Kategorien wie geliefert. */
const categoryOrder = (keys: string[]) => [
  ...keys.filter((k) => k === "vx"),
  ...keys.filter((k) => k !== "vx"),
];

const label = (s: SfxEntry, de: boolean) => (de && s.labelDe ? s.labelDe : s.label);

/** Höchstens so viele Zeilen auf einmal. */
const MAX_ROWS = 300;

/**
 * Asset-Browser → Audio: Soundeffekte aus `vx-content` (Kenney, CC0) nach Kategorien mit Suche.
 * Abspielknopf hört vor (direkt vom CDN), „+“ legt den Sound am Abspielkopf auf eine Tonspur.
 */
export function SfxBrowser() {
  const { t, i18n } = useTranslation();
  const sounds = useSfx((s) => s.sounds);
  const categories = useSfx((s) => s.categories);
  const status = useSfx((s) => s.status);
  const playing = useSfx((s) => s.playing);
  const adding = useSfx((s) => s.adding);
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const de = i18n.language.startsWith("de");
  useEffect(() => loadSfxCatalog(), []);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sounds
      .filter(
        (s) =>
          (category === "all" || s.category === category) &&
          (!q || label(s, de).toLowerCase().includes(q)),
      )
      .slice(0, MAX_ROWS);
  }, [sounds, category, query, de]);
  return (
    <div className="media-pool__main">
      <nav className="media-nav" aria-label={t("mediaPool.categories.audio")}>
        {["all", ...categoryOrder(Object.keys(categories))].map((c) => (
          <button
            key={c}
            type="button"
            className={["media-nav__item", c === category ? "is-active" : ""].join(" ").trim()}
            onClick={() => setCategory(c)}
          >
            {c === "all" ? t("sfx.all") : de ? categories[c].de : categories[c].en}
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
              placeholder={t("sfx.search")}
              aria-label={t("sfx.search")}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        {status === "loading" && <p className="media-pool__no-results">{t("sfx.loading")}</p>}
        {status === "error" && <p className="media-pool__no-results">{t("sfx.offline")}</p>}
        <ul className="sfx-list">
          {shown.map((s) => (
            <li key={s.id} className={["sfx-row", playing === s.id ? "is-playing" : ""].join(" ")}>
              <button
                type="button"
                className="sfx-row__play"
                aria-label={t(playing === s.id ? "sfx.stop" : "sfx.play")}
                onClick={() => toggleSfxPreview(s)}
              >
                {playing === s.id ? <Pause size={13} /> : <Play size={13} />}
              </button>
              <span
                className="sfx-row__name"
                title={`${label(s, de)} · ${s.source} (${s.license})`}
              >
                {label(s, de)}
              </span>
              <span className="sfx-row__duration">
                {s.duration.toFixed(s.duration < 1 ? 2 : 1)} s
              </span>
              <button
                type="button"
                className="sfx-row__add"
                aria-label={t("sfx.add")}
                disabled={adding.includes(s.id)}
                onClick={() => void addSfx(s)}
              >
                {adding.includes(s.id) ? (
                  <Loader2 size={13} className="spin" />
                ) : (
                  <Plus size={13} strokeWidth={2} />
                )}
              </button>
            </li>
          ))}
        </ul>
        <p className="transition-source">VX Studio · Kenney (kenney.nl) · CC0</p>
      </div>
    </div>
  );
}
