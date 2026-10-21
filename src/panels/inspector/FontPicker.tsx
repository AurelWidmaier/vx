import { Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { loadFontCatalog, useFonts, type FontFamily } from "../../engine/fonts";

/** Höchstens so viele Treffer zeigen (die Liste hat ~2000 Schriften). */
const MAX_RESULTS = 150;

/**
 * Schriftauswahl mit Suche über die ganze Fontsource-Liste. `used`: Schriften des Projekts, die
 * ohne Suche oben stehen.
 */
export function FontPicker({
  value,
  used,
  onChange,
}: {
  value: string;
  used: string[];
  onChange(id: string): void;
}) {
  const { t } = useTranslation();
  const families = useFonts((s) => s.families);
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const current = families.find((f) => f.id === value);
  return (
    <>
      <button
        ref={setButton}
        type="button"
        className={["select-box", open ? "is-open" : ""].join(" ").trim()}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t("text.font")}
        onClick={() => {
          loadFontCatalog();
          setOpen((o) => !o);
        }}
      >
        <span className="select-box__value">{current?.family ?? value}</span>
        <ChevronDown size={14} strokeWidth={2} aria-hidden />
      </button>
      {open &&
        button &&
        createPortal(
          <FontList
            anchor={button}
            value={value}
            used={used}
            onChoose={(id) => {
              setOpen(false);
              button.focus();
              if (id !== value) onChange(id);
            }}
            onClose={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  );
}

function FontList({
  anchor,
  value,
  used,
  onChoose,
  onClose,
}: {
  anchor: HTMLElement;
  value: string;
  used: string[];
  onChoose(id: string): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const families = useFonts((s) => s.families);
  const status = useFonts((s) => s.catalog);
  const ref = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const results = useMemo((): FontFamily[] => {
    const q = query.trim().toLowerCase();
    if (q) return families.filter((f) => f.family.toLowerCase().includes(q)).slice(0, MAX_RESULTS);
    // Ohne Suche: Schriften des Projekts zuerst, dann alphabetisch.
    const first = used
      .map((id) => families.find((f) => f.id === id))
      .filter((f): f is FontFamily => f !== undefined);
    const rest = families.filter((f) => !used.includes(f.id));
    return [...first, ...rest].slice(0, MAX_RESULTS);
  }, [families, query, used]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const a = anchor.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const below = a.bottom + 4 + r.height <= window.innerHeight - 4;
    setPos({
      left: Math.min(a.left, window.innerWidth - r.width - 4),
      top: below ? a.bottom + 4 : Math.max(4, a.top - 4 - r.height),
    });
  }, [anchor]);

  useEffect(() => {
    ref.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!ref.current?.contains(target) && !anchor.contains(target)) onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("blur", onClose);
    };
  }, [anchor, onClose]);

  // Tasten nur innerhalb der offenen Liste (wie `Select`); nicht an die Tastenzentrale weiterreichen.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") setActive((a) => Math.min(results.length - 1, a + 1));
    else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Enter") {
      const f = results[active];
      if (f) onChoose(f.id);
    } else if (e.key === "Escape") onClose();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={ref}
      className="font-list"
      style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
      onKeyDown={onKeyDown}
    >
      <label className="font-list__search">
        <Search size={14} strokeWidth={2} aria-hidden />
        <input
          autoFocus
          value={query}
          placeholder={t("text.searchFont")}
          aria-label={t("text.searchFont")}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
        />
      </label>
      <ul className="font-list__items" role="listbox" aria-label={t("text.font")}>
        {results.map((f, i) => (
          <li
            key={f.id}
            role="option"
            data-index={i}
            aria-selected={f.id === value}
            className={["select-list__option", i === active ? "is-active" : ""].join(" ").trim()}
            onPointerEnter={() => setActive(i)}
            onClick={() => onChoose(f.id)}
          >
            <span className="select-list__check">
              {f.id === value && <Check size={14} strokeWidth={2} aria-hidden />}
            </span>
            <span className="font-list__name">{f.family}</span>
            <span className="font-list__meta">{t(`text.category.${f.category}`, f.category)}</span>
          </li>
        ))}
        {results.length === 0 && (
          <li className="font-list__empty">
            {status === "loading" ? t("text.fontsLoading") : t("text.noFonts")}
          </li>
        )}
      </ul>
    </div>
  );
}
