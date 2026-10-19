import { useRef, type KeyboardEvent } from "react";

export interface TabItem<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
  /** Tooltip, z. B. warum ein Eintrag noch deaktiviert ist (Standard: Beschriftung). */
  title?: string;
}

interface TabsProps<T extends string> {
  value: T;
  items: readonly TabItem<NoInfer<T>>[];
  onChange(value: NoInfer<T>): void;
  /**
   * segment = Segment-Leiste (Einfach | HSL | Kurven …),
   * text = Reiter-Text mit Akzent-Unterstrich (Video | Audio | Geschwindigkeit …).
   */
  variant?: "segment" | "text";
  ariaLabel: string;
  className?: string;
}

/** Reiter-Leiste (role="tablist"); ←/→/Pos1/Ende wechseln (automatische Aktivierung). */
export function Tabs<T extends string>({
  value,
  items,
  onChange,
  variant = "segment",
  ariaLabel,
  className,
}: TabsProps<T>) {
  const list = useRef<HTMLDivElement>(null);

  const focusTab = (i: number) => {
    const item = items[i];
    if (!item) return;
    onChange(item.value);
    list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[i]?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const enabled = items.map((t, i) => (t.disabled ? -1 : i)).filter((i) => i >= 0);
    const pos = enabled.indexOf(items.findIndex((t) => t.value === value));
    let next: number | undefined;
    if (e.key === "ArrowRight") next = enabled[(pos + 1) % enabled.length];
    else if (e.key === "ArrowLeft") next = enabled[(pos - 1 + enabled.length) % enabled.length];
    else if (e.key === "Home") next = enabled[0];
    else if (e.key === "End") next = enabled[enabled.length - 1];
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    focusTab(next);
  };

  return (
    <div
      ref={list}
      role="tablist"
      aria-label={ariaLabel}
      className={[`tabs tabs--${variant}`, className ?? ""].join(" ").trim()}
      onKeyDown={onKeyDown}
    >
      {items.map((t) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={t.value === value}
          tabIndex={t.value === value ? 0 : -1}
          disabled={t.disabled}
          title={t.title ?? t.label}
          className={["tabs__tab", t.value === value ? "is-selected" : ""].join(" ").trim()}
          onClick={() => onChange(t.value)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
