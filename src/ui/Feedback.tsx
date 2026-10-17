import type { LucideIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

/** Platzhalter während des Ladens (Thumbnails, Listen). Schimmer entfällt bei „Bewegung reduzieren“. */
export function Skeleton({
  width,
  height,
  style,
}: {
  width?: number | string;
  height?: number | string;
  style?: CSSProperties;
}) {
  return <span className="skeleton" aria-hidden style={{ width, height, ...style }} />;
}

/**
 * Fortschrittsbalken. `value` 0..1; ohne Wert = unbestimmt (läuft, Dauer unbekannt).
 */
export function ProgressBar({ value, ariaLabel }: { value?: number; ariaLabel: string }) {
  const determinate = value !== undefined;
  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={determinate ? Math.round(value * 100) : undefined}
      className={["progress", determinate ? "" : "is-indeterminate"].join(" ").trim()}
    >
      <div
        className="progress__bar"
        style={determinate ? { width: `${Math.max(0, Math.min(1, value)) * 100}%` } : undefined}
      />
    </div>
  );
}

/** Leerer Zustand: kurzer Hinweis und eine Aktion („Medien importieren …“). */
export function EmptyState({
  icon: Icon,
  title,
  text,
  action,
}: {
  icon: LucideIcon;
  title: string;
  text?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <Icon size={28} strokeWidth={1.5} className="empty-state__icon" aria-hidden />
      <div className="empty-state__title">{title}</div>
      {text && <div className="empty-state__text">{text}</div>}
      {action}
    </div>
  );
}
