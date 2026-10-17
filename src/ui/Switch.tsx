import { useId } from "react";

interface SwitchProps {
  checked: boolean;
  onChange(checked: boolean): void;
  /** Sichtbare Beschriftung links; ohne sie muss `ariaLabel` gesetzt sein. */
  label?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
}

/** Ein/Aus-Schalter (role="switch"), mit Leertaste/Enter bedienbar. */
export function Switch({ checked, onChange, label, ariaLabel, disabled, className }: SwitchProps) {
  const id = useId();
  return (
    <span className={["switch-row", className ?? ""].join(" ").trim()}>
      {label && (
        <label htmlFor={id} className="switch-row__label">
          {label}
        </label>
      )}
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label ? undefined : ariaLabel}
        disabled={disabled}
        className={["switch", checked ? "is-on" : ""].join(" ").trim()}
        onClick={() => onChange(!checked)}
      >
        <span className="switch__thumb" />
      </button>
    </span>
  );
}
