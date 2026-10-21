import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useUi } from "../../app/ui-store";
import { selectRootSequence, useEditor } from "../../editor/store";
import { hasCuts } from "../../editor/transition-actions";
import { beginTransitionDrag, useTransitionDrag } from "../../editor/transition-drag";
import { EFFECT_MANIFESTS } from "../../engine/effects";
import { requestTransitionThumb, useTransitionThumbs } from "../../engine/transition-thumbs";

/** Übergänge (gl-transitions), alphabetisch. */
const TRANSITIONS = Object.values(EFFECT_MANIFESTS)
  .filter((m) => m.kind === "transition")
  .sort((a, b) => a.label.en.localeCompare(b.label.en));

/**
 * Asset-Browser → Übergänge: Kacheln mit gerenderter Vorschau, Suche. Klick legt den Übergang auf
 * den Schnitt am gewählten Clip bzw. am Abspielkopf (ein Undo-Schritt) und wählt ihn aus.
 */
export function TransitionBrowser() {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  // Neu zeichnen, wenn sich Schnitte ändern (Kacheln sind nur mit Schnitt nutzbar).
  useEditor(selectRootSequence);
  const enabled = hasCuts();
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? TRANSITIONS.filter((m) => m.label.en.toLowerCase().includes(q)) : TRANSITIONS;
  }, [query]);
  return (
    <div className="media-pool__main">
      <nav className="media-nav" aria-label={t("mediaPool.categories.transitions")}>
        <span className="media-nav__item is-active">{t("transitions.all")}</span>
      </nav>
      <div className="media-pool__content">
        <div className="media-pool__toolbar">
          <label className="media-search">
            <Search size={12} strokeWidth={2} aria-hidden />
            <input
              type="search"
              value={query}
              placeholder={t("transitions.search")}
              aria-label={t("transitions.search")}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        {!enabled && <p className="media-pool__no-results">{t("transitions.noCuts")}</p>}
        <TransitionDragGhost />
        <div className="transition-grid">
          {shown.map((m) => (
            <TransitionTile key={m.id} id={m.id} label={m.label.en} disabled={!enabled} />
          ))}
        </div>
      </div>
    </div>
  );
}

/** Beim Ziehen: Name am Zeiger (fest positioniert, über allem). */
function TransitionDragGhost() {
  const drag = useTransitionDrag();
  if (!drag.effectId) return null;
  return (
    <span
      className={["transition-ghost", drag.cut ? "is-over-cut" : ""].join(" ").trim()}
      style={{ left: drag.x + 12, top: drag.y + 12 }}
    >
      {drag.label}
    </span>
  );
}

function TransitionTile({ id, label, disabled }: { id: string; label: string; disabled: boolean }) {
  const url = useTransitionThumbs((s) => s.urls[id]);
  const selected = useUi((s) => s.selectedTransition);
  const active = useEditor((s) =>
    selectRootSequence(s).tracks.some((tr) =>
      tr.transitions.some((x) => x.id === selected && x.effect.effectId === id),
    ),
  );
  useEffect(() => requestTransitionThumb(id), [id]);
  return (
    <button
      type="button"
      className={["lut-card", "transition-card", active ? "is-selected" : ""].join(" ").trim()}
      title={label}
      disabled={disabled}
      onPointerDown={(e) => beginTransitionDrag(id, label, e.nativeEvent)}
    >
      <span className="lut-card__thumb transition-card__thumb">
        {url && <img src={url} alt="" draggable={false} />}
      </span>
      <span className="lut-card__name">{label}</span>
    </button>
  );
}
