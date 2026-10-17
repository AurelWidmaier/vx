import type { ReactNode } from "react";

/**
 * Auswahl-Kachel mit Grafik und Beschriftung darunter (Maskenformen, Geschwindigkeits-Vorlagen,
 * Presets). In einer Gruppe als Radio: `role="radio"` + `aria-checked`.
 */
export function Tile({
  label,
  selected,
  onSelect,
  children,
  disabled,
}: {
  label: string;
  selected: boolean;
  onSelect(): void;
  /** Grafik (Icon, Kurve, Vorschaubild). */
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      className={["tile", selected ? "is-selected" : ""].join(" ").trim()}
      onClick={onSelect}
    >
      <span className="tile__art">{children}</span>
      <span className="tile__label">{label}</span>
    </button>
  );
}

/** Gruppe von Kacheln (Radiogruppe, umbrechend). */
export function TileGroup({ ariaLabel, children }: { ariaLabel: string; children: ReactNode }) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="tile-group">
      {children}
    </div>
  );
}
