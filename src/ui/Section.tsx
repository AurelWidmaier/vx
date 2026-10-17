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
  children: ReactNode;
  className?: string;
}

/** Einklappbarer Abschnitt im Eigenschaften-Panel („Verwandeln“, „Einfach“, „Maske“ …). */
export function Section({
  title,
  enabled,
  onEnabledChange,
  actions,
  defaultOpen = true,
  children,
  className,
}: SectionProps) {
  const [open, setOpen] = useState(defaultOpen);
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
