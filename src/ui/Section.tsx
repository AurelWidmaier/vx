import { ChevronDown } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Checkbox } from "./Checkbox";

interface SectionProps {
  title: string;
  /** Mit Häkchen: Abschnitt (Effekt) ein-/ausschalten. */
  enabled?: boolean;
  onEnabledChange?(enabled: boolean): void;
  /** Rechts in der Kopfzeile (Zurücksetzen, Keyframe-Raute, Invertieren …). */
  actions?: ReactNode;
  defaultOpen?: boolean;
  /** Werte weichen vom Standard ab: Punkt in der Akzentfarbe hinter dem Titel. */
  edited?: boolean;
  /** Beschriftung des Punkts (Screenreader/Tooltip). */
  editedLabel?: string;
  /** Auf-/Zugeklappt merken (localStorage, pro Gerät). */
  persistKey?: string;
  children: ReactNode;
  className?: string;
}

function storedOpen(key: string | undefined, fallback: boolean): boolean {
  if (!key) return fallback;
  try {
    const v = localStorage.getItem(`vx.section.${key}`);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

/** Einklappbarer Abschnitt im Eigenschaften-Panel („Verwandeln“, „Einfach“, „Maske“ …). */
export function Section({
  title,
  enabled,
  onEnabledChange,
  actions,
  defaultOpen = true,
  edited,
  editedLabel,
  persistKey,
  children,
  className,
}: SectionProps) {
  const [open, setOpenState] = useState(() => storedOpen(persistKey, defaultOpen));
  const setOpen = (next: boolean) => {
    setOpenState(next);
    if (!persistKey) return;
    try {
      localStorage.setItem(`vx.section.${persistKey}`, next ? "1" : "0");
    } catch {
      // nicht speicherbar – kein Problem
    }
  };
  const bodyId = useId();
  const toggleable = enabled !== undefined && onEnabledChange !== undefined;
  return (
    <section
      className={["section", enabled === false ? "is-off" : "", className ?? ""]
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()}
    >
      <header className="section__header">
        {toggleable && <Checkbox checked={enabled} onChange={onEnabledChange} ariaLabel={title} />}
        <button
          type="button"
          className="section__title"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          {title}
          {edited && (
            <span
              className="section__edited"
              role="img"
              aria-label={editedLabel}
              title={editedLabel}
            />
          )}
          <ChevronDown
            size={12}
            strokeWidth={2.5}
            className="section__chevron"
            style={{ transform: open ? undefined : "rotate(-90deg)" }}
            aria-hidden
          />
        </button>
        {actions && <span className="section__actions">{actions}</span>}
      </header>
      {open && (
        <div id={bodyId} className="section__body">
          {children}
        </div>
      )}
    </section>
  );
}
