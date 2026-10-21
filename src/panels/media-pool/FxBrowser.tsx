import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { fxEffectOf, isFxClip } from "../../editor/commands/timeline";
import { beginFxDrag, useFxDrag } from "../../editor/fx-drag";
import { selectRootSequence, useEditor } from "../../editor/store";
import { EFFECT_MANIFESTS } from "../../engine/effects";
import {
  ANIMATION_FRAMES,
  requestFxFrames,
  requestFxStill,
  useFxThumbs,
} from "../../engine/fx-thumbs";

/** Bildeffekte (`effects/fx.*`), Reihenfolge wie im Ordner. */
const EFFECTS = Object.values(EFFECT_MANIFESTS).filter((m) => m.id.startsWith("fx."));
const CATEGORIES = ["all", ...new Set(EFFECTS.map((m) => m.category ?? "other"))];

/**
 * Asset-Browser → Effekte: eigene Bildeffekte mit gerenderter Vorschau (beim Überfahren
 * animiert), Gruppen und Suche. Klick: neuer Effekt-Clip am Abspielkopf bzw. Effekt der
 * gewählten Effekt-Clips ersetzen.
 */
export function FxBrowser() {
  const { t, i18n } = useTranslation();
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const de = i18n.language.startsWith("de");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return EFFECTS.filter(
      (m) =>
        (category === "all" || m.category === category) &&
        (!q || m.label.de.toLowerCase().includes(q) || m.label.en.toLowerCase().includes(q)),
    );
  }, [category, query]);
  return (
    <div className="media-pool__main">
      <nav className="media-nav" aria-label={t("mediaPool.categories.effects")}>
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            className={["media-nav__item", c === category ? "is-active" : ""].join(" ").trim()}
            onClick={() => setCategory(c)}
          >
            {t(`fx.category.${c}`)}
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
              placeholder={t("fx.search")}
              aria-label={t("fx.search")}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        <FxDragGhost />
        <div className="transition-grid">
          {shown.map((m) => (
            <FxTile key={m.id} id={m.id} label={de ? m.label.de : m.label.en} />
          ))}
        </div>
      </div>
    </div>
  );
}

/** Beim Ziehen: Name am Zeiger, hervorgehoben über einem passenden Clip. */
function FxDragGhost() {
  const drag = useFxDrag();
  if (!drag.effectId) return null;
  return (
    <span
      className={["transition-ghost", drag.clipId ? "is-over-cut" : ""].join(" ").trim()}
      style={{ left: drag.x + 12, top: drag.y + 12 }}
    >
      {drag.label}
    </span>
  );
}

function FxTile({ id, label }: { id: string; label: string }) {
  const still = useFxThumbs((s) => s.stills[id]);
  const frames = useFxThumbs((s) => s.frames[id]);
  const [hover, setHover] = useState(false);
  const [frame, setFrame] = useState(0);
  // Ausgewählt: ein gewählter Effekt-Clip trägt diesen Effekt.
  const selected = useUi((s) => s.selectedClips);
  const active = useEditor((s) =>
    selectRootSequence(s).tracks.some((tr) =>
      tr.clips.some(
        (c) => selected.includes(c.id) && isFxClip(c) && fxEffectOf(c)?.effectId === id,
      ),
    ),
  );
  useEffect(() => requestFxStill(id), [id]);
  useEffect(() => {
    if (!hover || !frames) return;
    const timer = window.setInterval(() => setFrame((f) => (f + 1) % ANIMATION_FRAMES), 100);
    return () => window.clearInterval(timer);
  }, [hover, frames]);
  const url = hover && frames ? frames[frame % frames.length] : still;
  return (
    <button
      type="button"
      className={["lut-card", "transition-card", active ? "is-selected" : ""].join(" ").trim()}
      title={label}
      onPointerEnter={() => {
        setHover(true);
        requestFxFrames(id);
      }}
      onPointerLeave={() => {
        setHover(false);
        setFrame(0);
      }}
      onPointerDown={(e) => beginFxDrag(id, label, e.nativeEvent)}
    >
      <span className="lut-card__thumb transition-card__thumb">
        {url && <img src={url} alt="" draggable={false} />}
      </span>
      <span className="lut-card__name">{label}</span>
    </button>
  );
}
