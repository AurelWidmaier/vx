import { Check, Minus } from "lucide-react";

interface CheckboxProps {
  checked: boolean;
  onChange(checked: boolean): void;
  label?: string;
  ariaLabel?: string;
  /** Teilweise ausgewählt (z. B. „Alle“ bei gemischter Auswahl). */
  indeterminate?: boolean;
  disabled?: boolean;
  className?: string;
}

/** Kontrollkästchen im eigenen Stil; das echte `<input>` bleibt für Tastatur und Screenreader. */
export function Checkbox({
  checked,
  onChange,
  label,
  ariaLabel,
  indeterminate,
  disabled,
  className,
}: CheckboxProps) {
  return (
    <label
      className={["checkbox", disabled ? "is-disabled" : "", className ?? ""]
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()}
    >
      <input
        type="checkbox"
        className="checkbox__input"
        checked={checked}
        disabled={disabled}
        aria-label={label ? undefined : ariaLabel}
        aria-checked={indeterminate ? "mixed" : checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="checkbox__box" aria-hidden>
        {indeterminate ? (
          <Minus size={12} strokeWidth={3} />
        ) : checked ? (
          <Check size={12} strokeWidth={3} />
        ) : null}
      </span>
      {label && <span className="checkbox__label">{label}</span>}
    </label>
  );
}
