import type { LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";
import { Tooltip } from "./Tooltip";

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon;
  /** Tooltip und Name für Screenreader. */
  label: string;
  /** Aktuelle Tastenbelegung für den Tooltip (plattformneutral, z. B. „Mod+B“). */
  shortcut?: string;
  /** Umschalter: eingeschaltet. */
  active?: boolean;
  size?: "sm" | "md";
}

/** Quadratischer Icon-Button mit Tooltip (inkl. Taste). */
export function IconButton({
  icon: Icon,
  label,
  shortcut,
  active,
  size = "md",
  className,
  ...rest
}: IconButtonProps) {
  return (
    <Tooltip label={label} shortcut={shortcut}>
      <button
        type="button"
        className={[
          "icon-button",
          size === "sm" ? "icon-button--sm" : "",
          active ? "is-active" : "",
          className ?? "",
        ]
          .join(" ")
          .replace(/\s+/g, " ")
          .trim()}
        aria-label={label}
        aria-pressed={active}
        {...rest}
      >
        <Icon size={size === "sm" ? 14 : 16} strokeWidth={1.75} aria-hidden />
      </button>
    </Tooltip>
  );
}
