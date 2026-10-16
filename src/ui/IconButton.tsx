import type { LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon;
  label: string;
  active?: boolean;
}

/** Quadratischer Icon-Button; das Label dient als Tooltip und für Screenreader. */
export function IconButton({ icon: Icon, label, active, className, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      className={["icon-button", active ? "is-active" : "", className ?? ""].join(" ").trim()}
      title={label}
      aria-label={label}
      aria-pressed={active}
      {...rest}
    >
      <Icon size={16} strokeWidth={1.75} />
    </button>
  );
}
