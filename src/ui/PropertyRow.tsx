import type { ReactNode } from "react";

interface PropertyRowProps {
  label: string;
  /** Für `<label htmlFor>` (Zahlenfeld/Auswahl); bei Slidern reicht `aria-label`. */
  htmlFor?: string;
  /**
   * inline = Label links, Steuerung rechts (Position, Drehen, Auswahl);
   * stacked = Label oben, Steuerung über die volle Breite (Slider mit Zahl);
   * split = Label nimmt den Platz, Steuerung rechtsbündig (Schalter).
   */
  layout?: "inline" | "stacked" | "split";
  children: ReactNode;
  /** Ganz rechts: Keyframe-Raute bzw. Zurücksetzen – in allen Zeilen bündig. */
  trailing?: ReactNode;
  disabled?: boolean;
}

/** Eine Zeile im Eigenschaften-Panel mit fester Spaltenaufteilung. */
export function PropertyRow({
  label,
  htmlFor,
  layout = "inline",
  children,
  trailing,
  disabled,
}: PropertyRowProps) {
  return (
    <div
      className={["property-row", `property-row--${layout}`, disabled ? "is-disabled" : ""]
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()}
    >
      {htmlFor ? (
        <label className="property-row__label" htmlFor={htmlFor}>
          {label}
        </label>
      ) : (
        <span className="property-row__label">{label}</span>
      )}
      <div className="property-row__control">{children}</div>
      <div className="property-row__trailing">{trailing}</div>
    </div>
  );
}
