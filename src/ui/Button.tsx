import type { LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "sm" | "md";
  icon?: LucideIcon;
}

/** Text-Button. Primär = Akzent (eine Hauptaktion pro Bereich), sonst sekundär/ghost/danger. */
export function Button({
  variant = "secondary",
  size = "md",
  icon: Icon,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={[
        "button",
        `button--${variant}`,
        size === "sm" ? "button--sm" : "",
        className ?? "",
      ]
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()}
      {...rest}
    >
      {Icon && <Icon size={14} strokeWidth={2} aria-hidden />}
      {children}
    </button>
  );
}
